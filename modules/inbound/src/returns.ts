import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db, EventBus } from "@logistics/contracts";
import { AppError, DateOnlySchema } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { dateOnly, toIso } from "./dates.ts";
import { receiveStockIn } from "./stock-service.ts";

/**
 * Customer return receipts. Lines are received first and later disposed as
 * GOOD (back to saleable stock), SCRAP or REPAIR (no stock increase).
 */

export const ReturnStatusSchema = z.enum(["RECEIVED", "DISPOSED"]);
export type ReturnStatus = z.infer<typeof ReturnStatusSchema>;

export const ReturnDispositionSchema = z.enum(["GOOD", "SCRAP", "REPAIR"]);
export type ReturnDisposition = z.infer<typeof ReturnDispositionSchema>;

export const CreateReturnLineInputSchema = z.object({
  itemId: z.string().uuid(),
  quantity: z.number().int().positive(),
  batch: z.string().max(64).optional(),
  expiryDate: DateOnlySchema.optional(),
});
export type CreateReturnLineInput = z.infer<typeof CreateReturnLineInputSchema>;

export const CreateReturnInputSchema = z.object({
  returnNo: z.string().trim().min(1).max(64),
  customerId: z.string().uuid().optional(),
  originalOrderNo: z.string().trim().min(1).max(64).optional(),
  warehouseId: z.string().uuid(),
  lines: z.array(CreateReturnLineInputSchema).min(1).max(200),
});
export type CreateReturnInput = z.infer<typeof CreateReturnInputSchema>;

export const DisposeReturnLineInputSchema = z.object({
  lineId: z.string().uuid(),
  disposition: ReturnDispositionSchema,
});
export type DisposeReturnLineInput = z.infer<typeof DisposeReturnLineInputSchema>;

export const DisposeReturnInputSchema = z.object({
  lines: z.array(DisposeReturnLineInputSchema).min(1).max(200),
});
export type DisposeReturnInput = z.infer<typeof DisposeReturnInputSchema>;

export const ListReturnsQuerySchema = z.object({
  status: ReturnStatusSchema.optional(),
  warehouseId: z.string().uuid().optional(),
});
export type ListReturnsQuery = z.infer<typeof ListReturnsQuerySchema>;

export interface ReturnLineView {
  id: string;
  lineNo: number;
  itemId: string;
  itemName: string;
  quantity: number;
  batch: string | null;
  expiryDate: string | null;
  disposition: ReturnDisposition | null;
}

export interface ReturnSummary {
  id: string;
  returnNo: string;
  customerId: string | null;
  originalOrderNo: string | null;
  warehouseId: string;
  status: ReturnStatus;
  lineCount: number;
  totalQuantity: number;
  createdAt: string;
  disposedAt: string | null;
}

export interface ReturnReceipt extends ReturnSummary {
  lines: ReturnLineView[];
}

interface ReturnRow {
  id: string;
  return_no: string;
  customer_id: string | null;
  original_order_no: string | null;
  warehouse_id: string;
  status: ReturnStatus;
  created_at: Date | string;
  disposed_at: Date | string | null;
}

interface ReturnSummaryRow extends ReturnRow {
  line_count: number | string;
  total_quantity: number | string;
}

interface ReturnLineRow {
  id: string;
  line_no: number;
  item_id: string;
  quantity: number;
  batch: string;
  expiry_date: Date | string | null;
  disposition: ReturnDisposition | null;
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

function mapSummary(row: ReturnSummaryRow): ReturnSummary {
  return {
    id: row.id,
    returnNo: row.return_no,
    customerId: row.customer_id,
    originalOrderNo: row.original_order_no,
    warehouseId: row.warehouse_id,
    status: row.status,
    lineCount: Number(row.line_count),
    totalQuantity: Number(row.total_quantity),
    createdAt: toIso(row.created_at),
    disposedAt: row.disposed_at === null ? null : toIso(row.disposed_at),
  };
}

function mapLine(row: ReturnLineRow, itemName: string): ReturnLineView {
  return {
    id: row.id,
    lineNo: row.line_no,
    itemId: row.item_id,
    itemName,
    quantity: row.quantity,
    batch: row.batch === "" ? null : row.batch,
    expiryDate: dateOnly(row.expiry_date),
    disposition: row.disposition,
  };
}

export class ReturnReceiptService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
    private readonly events?: EventBus,
  ) {}

  async list(tenantId: string, query: ListReturnsQuery): Promise<ReturnSummary[]> {
    const { rows } = await this.db.query<ReturnSummaryRow>(
      `select r.*,
              count(l.id)::int as line_count,
              coalesce(sum(l.quantity), 0)::int as total_quantity
         from inbound.return_receipt r
         left join inbound.return_line l on l.return_id = r.id and l.tenant_id = r.tenant_id
        where r.tenant_id = $1
          and ($2::text is null or r.status = $2)
          and ($3::uuid is null or r.warehouse_id = $3)
        group by r.id
        order by r.created_at desc, r.id asc
        limit 500`,
      [tenantId, query.status ?? null, query.warehouseId ?? null],
    );
    return rows.map(mapSummary);
  }

  async get(tenantId: string, id: string): Promise<ReturnReceipt | null> {
    const { rows } = await this.db.query<ReturnRow>(
      `select * from inbound.return_receipt where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    const row = rows[0];
    if (!row) return null;
    const lines = await this.loadLines(this.db, tenantId, id);
    return this.hydrate(tenantId, row, lines);
  }

  async create(tenantId: string, input: CreateReturnInput): Promise<ReturnReceipt> {
    let id: string;
    try {
      id = await withTransaction(this.db, async (client) => {
        const receiptId = randomUUID();
        await client.query(
          `insert into inbound.return_receipt
             (id, tenant_id, return_no, customer_id, original_order_no, warehouse_id)
           values ($1, $2, $3, $4, $5, $6)`,
          [
            receiptId,
            tenantId,
            input.returnNo,
            input.customerId ?? null,
            input.originalOrderNo ?? null,
            input.warehouseId,
          ],
        );
        for (const [index, line] of input.lines.entries()) {
          await client.query(
            `insert into inbound.return_line
               (id, tenant_id, return_id, line_no, item_id, quantity, batch, expiry_date)
             values ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              randomUUID(),
              tenantId,
              receiptId,
              index + 1,
              line.itemId,
              line.quantity,
              line.batch ?? "",
              line.expiryDate ?? null,
            ],
          );
        }
        return receiptId;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "returnNo already exists", { returnNo: input.returnNo });
      }
      throw error;
    }

    const receipt = await this.get(tenantId, id);
    if (!receipt) throw new AppError("INTERNAL", "return receipt disappeared after create");
    return receipt;
  }

  /**
   * Dispose every line of a RECEIVED return. GOOD lines are written back to
   * stock through the provided port callback; SCRAP and REPAIR only record the
   * disposition. The return and its lines are locked while validating, so a
   * second dispose cannot race.
   */
  async dispose(tenantId: string, id: string, input: DisposeReturnInput): Promise<ReturnReceipt> {
    await withTransaction(this.db, async (client) => {
      const { rows } = await client.query<ReturnRow>(
        `select * from inbound.return_receipt
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, id],
      );
      const receipt = rows[0];
      if (!receipt) throw new AppError("NOT_FOUND", "return receipt not found");
      if (receipt.status !== "RECEIVED") {
        throw new AppError("CONFLICT", "return receipt is already disposed");
      }

      const lines = await this.loadLines(client, tenantId, id, true);
      const byId = new Map(lines.map((line) => [line.id, line]));
      const decisions = new Map<string, DisposeReturnLineInput>();
      for (const decision of input.lines) {
        if (decisions.has(decision.lineId)) {
          throw new AppError("VALIDATION_FAILED", "return line is disposed twice", {
            lineId: decision.lineId,
          });
        }
        if (!byId.has(decision.lineId)) {
          throw new AppError("NOT_FOUND", "return line not found", { lineId: decision.lineId });
        }
        decisions.set(decision.lineId, decision);
      }
      const missing = lines.filter((line) => !decisions.has(line.id)).map((line) => line.id);
      if (missing.length > 0) {
        throw new AppError("VALIDATION_FAILED", "a disposition is required for every return line", {
          missing,
        });
      }

      for (const line of lines) {
        const decision = decisions.get(line.id)!;
        if (decision.disposition === "GOOD") {
          await receiveStockIn(
            client,
            this.itemNames,
            {
              tenantId,
              warehouseId: receipt.warehouse_id,
              itemId: line.item_id,
              quantity: line.quantity,
              ...(line.batch ? { batch: line.batch } : {}),
              ...(line.expiry_date ? { expiryDate: dateOnly(line.expiry_date)! } : {}),
            },
            { kind: "RETURN_GOOD", referenceType: "return_receipt", referenceId: id },
            this.events,
          );
        }
        await client.query(
          `update inbound.return_line set disposition = $3 where tenant_id = $1 and id = $2`,
          [tenantId, line.id, decision.disposition],
        );
      }

      await client.query(
        `update inbound.return_receipt set status = 'DISPOSED', disposed_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
    });

    const receipt = await this.get(tenantId, id);
    if (!receipt) throw new AppError("NOT_FOUND", "return receipt not found");
    return receipt;
  }

  private async loadLines(
    db: Db,
    tenantId: string,
    returnId: string,
    forUpdate = false,
  ): Promise<ReturnLineRow[]> {
    const { rows } = await db.query<ReturnLineRow>(
      `select id, line_no, item_id, quantity, batch, expiry_date, disposition
         from inbound.return_line
        where tenant_id = $1 and return_id = $2
        order by line_no asc
        ${forUpdate ? "for update" : ""}`,
      [tenantId, returnId],
    );
    return rows;
  }

  private async hydrate(tenantId: string, row: ReturnRow, lines: ReturnLineRow[]): Promise<ReturnReceipt> {
    const names =
      lines.length > 0
        ? await this.itemNames(tenantId, [...new Set(lines.map((line) => line.item_id))])
        : new Map<string, string>();
    const totalQuantity = lines.reduce((total, line) => total + line.quantity, 0);
    return {
      ...mapSummary({
        ...row,
        line_count: lines.length,
        total_quantity: totalQuantity,
      }),
      lines: lines.map((line) => mapLine(line, names.get(line.item_id) ?? line.item_id)),
    };
  }
}
