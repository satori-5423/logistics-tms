import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db, EventBus } from "@logistics/contracts";
import { AppError, DateOnlySchema } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { dateOnly, toIso } from "./dates.ts";
import { consumeStockIn } from "./stock-consumption.ts";
import { receiveStockIn, resolveAllocationStrategyIn } from "./stock-service.ts";

/**
 * Inter-warehouse transfers. Source stock leaves on dispatch (TRANSFER_OUT) and
 * destination stock is created on receive (TRANSFER_IN).
 */

export const TransferStatusSchema = z.enum(["DRAFT", "IN_TRANSIT", "RECEIVED", "CANCELLED"]);
export type TransferStatus = z.infer<typeof TransferStatusSchema>;

export const TransferLineInputSchema = z.object({
  itemId: z.string().uuid(),
  quantity: z.number().int().positive(),
  batch: z.string().max(64).optional(),
  expiryDate: DateOnlySchema.optional(),
});
export type TransferLineInput = z.infer<typeof TransferLineInputSchema>;

export const CreateTransferInputSchema = z.object({
  reference: z.string().trim().min(1).max(64),
  fromWarehouseId: z.string().uuid(),
  toWarehouseId: z.string().uuid(),
  lines: z.array(TransferLineInputSchema).min(1).max(200),
});
export type CreateTransferInput = z.infer<typeof CreateTransferInputSchema>;

export const ListTransfersQuerySchema = z.object({
  status: TransferStatusSchema.optional(),
  warehouseId: z.string().uuid().optional(),
});
export type ListTransfersQuery = z.infer<typeof ListTransfersQuerySchema>;

export interface TransferLine {
  id: string;
  lineNo: number;
  itemId: string;
  itemName: string;
  quantity: number;
  batch: string | null;
  expiryDate: string | null;
}

export interface TransferSummary {
  id: string;
  reference: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  status: TransferStatus;
  lineCount: number;
  totalQuantity: number;
  createdAt: string;
  dispatchedAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
}

export interface Transfer extends TransferSummary {
  lines: TransferLine[];
}

interface TransferRow {
  id: string;
  reference: string;
  from_warehouse_id: string;
  to_warehouse_id: string;
  status: TransferStatus;
  created_at: Date | string;
  dispatched_at: Date | string | null;
  received_at: Date | string | null;
  cancelled_at: Date | string | null;
}

interface TransferSummaryRow extends TransferRow {
  line_count: number | string;
  total_quantity: number | string;
}

interface TransferLineRow {
  id: string;
  line_no: number;
  item_id: string;
  quantity: number;
  batch: string;
  expiry_date: Date | string | null;
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

function mapSummary(row: TransferSummaryRow): TransferSummary {
  return {
    id: row.id,
    reference: row.reference,
    fromWarehouseId: row.from_warehouse_id,
    toWarehouseId: row.to_warehouse_id,
    status: row.status,
    lineCount: Number(row.line_count),
    totalQuantity: Number(row.total_quantity),
    createdAt: toIso(row.created_at),
    dispatchedAt: row.dispatched_at === null ? null : toIso(row.dispatched_at),
    receivedAt: row.received_at === null ? null : toIso(row.received_at),
    cancelledAt: row.cancelled_at === null ? null : toIso(row.cancelled_at),
  };
}

function mapLine(row: TransferLineRow, itemName: string): TransferLine {
  return {
    id: row.id,
    lineNo: row.line_no,
    itemId: row.item_id,
    itemName,
    quantity: row.quantity,
    batch: row.batch === "" ? null : row.batch,
    expiryDate: dateOnly(row.expiry_date),
  };
}

export class TransferService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
    private readonly events?: EventBus,
  ) {}

  async list(tenantId: string, query: ListTransfersQuery): Promise<TransferSummary[]> {
    const { rows } = await this.db.query<TransferSummaryRow>(
      `select t.*,
              count(l.id)::int as line_count,
              coalesce(sum(l.quantity), 0)::int as total_quantity
         from inbound.transfer t
         left join inbound.transfer_line l on l.transfer_id = t.id and l.tenant_id = t.tenant_id
        where t.tenant_id = $1
          and ($2::text is null or t.status = $2)
          and ($3::uuid is null or t.from_warehouse_id = $3 or t.to_warehouse_id = $3)
        group by t.id
        order by t.created_at desc, t.id asc
        limit 500`,
      [tenantId, query.status ?? null, query.warehouseId ?? null],
    );
    return rows.map(mapSummary);
  }

  async get(tenantId: string, id: string): Promise<Transfer | null> {
    const { rows } = await this.db.query<TransferRow>(
      `select * from inbound.transfer where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    const row = rows[0];
    if (!row) return null;
    const lines = await this.loadLines(this.db, tenantId, id);
    return this.hydrate(tenantId, row, lines);
  }

  async create(tenantId: string, input: CreateTransferInput): Promise<Transfer> {
    if (input.fromWarehouseId === input.toWarehouseId) {
      throw new AppError("UNPROCESSABLE", "source and destination warehouses must differ");
    }
    let id: string;
    try {
      id = await withTransaction(this.db, async (client) => {
        const transferId = randomUUID();
        await client.query(
          `insert into inbound.transfer
             (id, tenant_id, reference, from_warehouse_id, to_warehouse_id)
           values ($1, $2, $3, $4, $5)`,
          [transferId, tenantId, input.reference, input.fromWarehouseId, input.toWarehouseId],
        );
        for (const [index, line] of input.lines.entries()) {
          await client.query(
            `insert into inbound.transfer_line
               (id, tenant_id, transfer_id, line_no, item_id, quantity, batch, expiry_date)
             values ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              randomUUID(),
              tenantId,
              transferId,
              index + 1,
              line.itemId,
              line.quantity,
              line.batch ?? "",
              line.expiryDate ?? null,
            ],
          );
        }
        return transferId;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "reference already exists", { reference: input.reference });
      }
      throw error;
    }
    const transfer = await this.get(tenantId, id);
    if (!transfer) throw new AppError("INTERNAL", "transfer disappeared after create");
    return transfer;
  }

  /** DRAFT -> IN_TRANSIT: consume source stock and record TRANSFER_OUT. */
  async dispatch(tenantId: string, id: string): Promise<Transfer> {
    await withTransaction(this.db, async (client) => {
      const transfer = await this.lockTransfer(client, tenantId, id);
      if (transfer.status !== "DRAFT") {
        throw new AppError("CONFLICT", "only a draft transfer can be dispatched");
      }
      const lines = await this.loadLines(client, tenantId, id);
      const strategy = await resolveAllocationStrategyIn(client, tenantId, transfer.from_warehouse_id);
      for (const line of lines) {
        await consumeStockIn(
          client,
          tenantId,
          transfer.from_warehouse_id,
          line.item_id,
          line.quantity,
          strategy,
          {
            batch: line.batch,
            movement: {
              kind: "TRANSFER_OUT",
              referenceType: "transfer_line",
              referenceId: line.id,
            },
          },
        );
      }
      await client.query(
        `update inbound.transfer set status = 'IN_TRANSIT', dispatched_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
    });
    const transfer = await this.get(tenantId, id);
    if (!transfer) throw new AppError("NOT_FOUND", "transfer not found");
    return transfer;
  }

  /** IN_TRANSIT -> RECEIVED: create destination stock and record TRANSFER_IN. */
  async receive(tenantId: string, id: string): Promise<Transfer> {
    await withTransaction(this.db, async (client) => {
      const transfer = await this.lockTransfer(client, tenantId, id);
      if (transfer.status !== "IN_TRANSIT") {
        throw new AppError("CONFLICT", "only an in-transit transfer can be received");
      }
      const lines = await this.loadLines(client, tenantId, id);
      for (const line of lines) {
        const { rows: dispatched } = await client.query<{ batch: string; quantity: number }>(
          `select batch, sum(-quantity)::int as quantity
             from inbound.batch_movement
            where tenant_id = $1
              and kind = 'TRANSFER_OUT'
              and reference_type = 'transfer_line'
              and reference_id = $2
            group by batch
            order by batch asc`,
          [tenantId, line.id],
        );
        if (dispatched.length === 0) {
          throw new AppError("CONFLICT", "transfer line has no dispatched stock", {
            lineId: line.id,
          });
        }
        for (const lot of dispatched) {
          await receiveStockIn(
            client,
            this.itemNames,
            {
              tenantId,
              warehouseId: transfer.to_warehouse_id,
              itemId: line.item_id,
              quantity: Number(lot.quantity),
              ...(lot.batch ? { batch: lot.batch } : {}),
              ...(line.expiry_date ? { expiryDate: dateOnly(line.expiry_date)! } : {}),
            },
            { kind: "TRANSFER_IN", referenceType: "transfer_line", referenceId: line.id },
            this.events,
          );
        }
      }
      await client.query(
        `update inbound.transfer set status = 'RECEIVED', received_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
    });
    const transfer = await this.get(tenantId, id);
    if (!transfer) throw new AppError("NOT_FOUND", "transfer not found");
    return transfer;
  }

  /** Cancel a DRAFT transfer. Cancelling twice is a no-op. */
  async cancel(tenantId: string, id: string): Promise<Transfer> {
    await withTransaction(this.db, async (client) => {
      const transfer = await this.lockTransfer(client, tenantId, id);
      if (transfer.status === "CANCELLED") return;
      if (transfer.status !== "DRAFT") {
        throw new AppError("CONFLICT", "only a draft transfer can be cancelled");
      }
      await client.query(
        `update inbound.transfer set status = 'CANCELLED', cancelled_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
    });
    const transfer = await this.get(tenantId, id);
    if (!transfer) throw new AppError("NOT_FOUND", "transfer not found");
    return transfer;
  }

  private async lockTransfer(client: Db, tenantId: string, id: string): Promise<TransferRow> {
    const { rows } = await client.query<TransferRow>(
      `select * from inbound.transfer where tenant_id = $1 and id = $2 for update`,
      [tenantId, id],
    );
    const transfer = rows[0];
    if (!transfer) throw new AppError("NOT_FOUND", "transfer not found");
    return transfer;
  }

  private async loadLines(db: Db, tenantId: string, id: string): Promise<TransferLineRow[]> {
    const { rows } = await db.query<TransferLineRow>(
      `select id, line_no, item_id, quantity, batch, expiry_date
         from inbound.transfer_line
        where tenant_id = $1 and transfer_id = $2
        order by line_no asc`,
      [tenantId, id],
    );
    return rows;
  }

  private async hydrate(
    tenantId: string,
    row: TransferRow,
    lines: TransferLineRow[],
  ): Promise<Transfer> {
    const names =
      lines.length > 0
        ? await this.itemNames(tenantId, [...new Set(lines.map((line) => line.item_id))])
        : new Map<string, string>();
    return {
      ...mapSummary({
        ...row,
        line_count: lines.length,
        total_quantity: lines.reduce((total, line) => total + line.quantity, 0),
      }),
      lines: lines.map((line) => mapLine(line, names.get(line.item_id) ?? line.item_id)),
    };
  }
}
