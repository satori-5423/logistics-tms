import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db, EventBus } from "@logistics/contracts";
import { AppError, DateOnlySchema } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { dateOnly, toIso } from "./dates.ts";
import { receiveStockIn } from "./stock-service.ts";

/**
 * ASN (advance ship notice) and arrival scheduling. ASNs are module-local:
 * no other module consumes them yet, so the DTOs stay here instead of
 * `contracts/`.
 */

export const AsnStatusSchema = z.enum(["EXPECTED", "PARTIAL", "RECEIVED", "CANCELLED"]);
export type AsnStatus = z.infer<typeof AsnStatusSchema>;

const IsoTimestampSchema = z.string().datetime({ offset: true });

export const AsnLineInputSchema = z.object({
  itemId: z.string().uuid(),
  quantity: z.number().int().positive(),
  batch: z.string().max(64).optional(),
  expiryDate: DateOnlySchema.optional(),
});
export type AsnLineInput = z.infer<typeof AsnLineInputSchema>;

export const CreateAsnInputSchema = z.object({
  asnNo: z.string().trim().min(1).max(64),
  warehouseId: z.string().uuid(),
  supplierName: z.string().trim().min(1).max(200),
  expectedAt: IsoTimestampSchema,
  lines: z.array(AsnLineInputSchema).min(1).max(200),
});
export type CreateAsnInput = z.infer<typeof CreateAsnInputSchema>;

export const ReceiveAsnLineInputSchema = z.object({
  lineId: z.string().uuid(),
  quantity: z.number().int().positive(),
});
export type ReceiveAsnLineInput = z.infer<typeof ReceiveAsnLineInputSchema>;

export const ReceiveAsnInputSchema = z.object({
  lines: z.array(ReceiveAsnLineInputSchema).min(1).max(200),
});
export type ReceiveAsnInput = z.infer<typeof ReceiveAsnInputSchema>;

export const ListAsnsQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  status: AsnStatusSchema.optional(),
});
export type ListAsnsQuery = z.infer<typeof ListAsnsQuerySchema>;

export interface AsnLine {
  id: string;
  lineNo: number;
  itemId: string;
  itemName: string;
  quantity: number;
  receivedQuantity: number;
  remainingQuantity: number;
  batch: string | null;
  expiryDate: string | null;
}

export interface AsnSummary {
  id: string;
  asnNo: string;
  warehouseId: string;
  supplierName: string;
  expectedAt: string;
  status: AsnStatus;
  lineCount: number;
  totalQuantity: number;
  receivedQuantity: number;
  createdAt: string;
  updatedAt: string;
}

export interface Asn extends AsnSummary {
  lines: AsnLine[];
}

interface AsnRow {
  id: string;
  asn_no: string;
  warehouse_id: string;
  supplier_name: string;
  expected_at: Date | string;
  status: AsnStatus;
  created_at: Date | string;
  updated_at: Date | string;
}

interface AsnSummaryRow extends AsnRow {
  line_count: number | string;
  total_quantity: number | string;
  received_quantity: number | string;
}

interface AsnLineRow {
  id: string;
  line_no: number;
  item_id: string;
  quantity: number;
  received_quantity: number;
  batch: string;
  expiry_date: Date | string | null;
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

function mapSummary(row: AsnSummaryRow): AsnSummary {
  return {
    id: row.id,
    asnNo: row.asn_no,
    warehouseId: row.warehouse_id,
    supplierName: row.supplier_name,
    expectedAt: toIso(row.expected_at),
    status: row.status,
    lineCount: Number(row.line_count),
    totalQuantity: Number(row.total_quantity),
    receivedQuantity: Number(row.received_quantity),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapLine(row: AsnLineRow, itemName: string): AsnLine {
  return {
    id: row.id,
    lineNo: row.line_no,
    itemId: row.item_id,
    itemName,
    quantity: row.quantity,
    receivedQuantity: row.received_quantity,
    remainingQuantity: row.quantity - row.received_quantity,
    batch: row.batch === "" ? null : row.batch,
    expiryDate: dateOnly(row.expiry_date),
  };
}

export class AsnService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
    private readonly events?: EventBus,
  ) {}

  async list(tenantId: string, query: ListAsnsQuery): Promise<AsnSummary[]> {
    const { rows } = await this.db.query<AsnSummaryRow>(
      `select a.*,
              count(l.id)::int as line_count,
              coalesce(sum(l.quantity), 0)::int as total_quantity,
              coalesce(sum(l.received_quantity), 0)::int as received_quantity
         from inbound.asn a
         left join inbound.asn_line l on l.asn_id = a.id and l.tenant_id = a.tenant_id
        where a.tenant_id = $1
          and ($2::uuid is null or a.warehouse_id = $2)
          and ($3::text is null or a.status = $3)
        group by a.id
        order by a.expected_at desc, a.id asc
        limit 200`,
      [tenantId, query.warehouseId ?? null, query.status ?? null],
    );
    return rows.map(mapSummary);
  }

  async get(tenantId: string, id: string): Promise<Asn | null> {
    const { rows } = await this.db.query<AsnRow>(
      `select * from inbound.asn where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    const row = rows[0];
    if (!row) return null;
    const lines = await this.loadLines(this.db, tenantId, id);
    return this.hydrate(tenantId, row, lines);
  }

  /** Create an ASN in EXPECTED state. `asnNo` is unique per tenant. */
  async create(tenantId: string, input: CreateAsnInput): Promise<Asn> {
    let id: string;
    try {
      id = await withTransaction(this.db, async (client) => {
        const asnId = randomUUID();
        await client.query(
          `insert into inbound.asn
             (id, tenant_id, asn_no, warehouse_id, supplier_name, expected_at)
           values ($1, $2, $3, $4, $5, $6)`,
          [asnId, tenantId, input.asnNo, input.warehouseId, input.supplierName, input.expectedAt],
        );
        for (const [index, line] of input.lines.entries()) {
          await client.query(
            `insert into inbound.asn_line
               (id, tenant_id, asn_id, line_no, item_id, quantity, batch, expiry_date)
             values ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              randomUUID(),
              tenantId,
              asnId,
              index + 1,
              line.itemId,
              line.quantity,
              line.batch ?? "",
              line.expiryDate ?? null,
            ],
          );
        }
        return asnId;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "asnNo already exists", { asnNo: input.asnNo });
      }
      throw error;
    }
    const asn = await this.get(tenantId, id);
    if (!asn) throw new AppError("INTERNAL", "asn disappeared after create");
    return asn;
  }

  /**
   * Receive one or more ASN lines. The ASN and its lines are locked while the
   * quantities are validated, so concurrent receipts cannot over-receive a
   * line. Stock is written in the same transaction through `receiveStockIn`.
   */
  async receive(tenantId: string, id: string, input: ReceiveAsnInput): Promise<Asn> {
    await withTransaction(this.db, async (client) => {
      const { rows } = await client.query<AsnRow>(
        `select * from inbound.asn where tenant_id = $1 and id = $2 for update`,
        [tenantId, id],
      );
      const asn = rows[0];
      if (!asn) throw new AppError("NOT_FOUND", "asn not found");
      if (asn.status === "CANCELLED") throw new AppError("CONFLICT", "asn is cancelled");
      if (asn.status === "RECEIVED") throw new AppError("CONFLICT", "asn is already received");

      const lines = await this.loadLines(client, tenantId, id, true);
      const byId = new Map(lines.map((line) => [line.id, line]));
      const remaining = new Map(lines.map((line) => [line.id, line.quantity - line.received_quantity]));

      for (const request of input.lines) {
        const line = byId.get(request.lineId);
        if (!line) throw new AppError("NOT_FOUND", "asn line not found", { lineId: request.lineId });
        const left = remaining.get(line.id) ?? 0;
        if (request.quantity > left) {
          throw new AppError("UNPROCESSABLE", "received quantity exceeds the remaining quantity", {
            lineId: line.id,
            remaining: left,
          });
        }
        remaining.set(line.id, left - request.quantity);
      }

      for (const request of input.lines) {
        const line = byId.get(request.lineId)!;
        await receiveStockIn(
          client,
          this.itemNames,
          {
            tenantId,
            warehouseId: asn.warehouse_id,
            itemId: line.item_id,
            quantity: request.quantity,
            ...(line.batch ? { batch: line.batch } : {}),
            ...(line.expiry_date ? { expiryDate: dateOnly(line.expiry_date)! } : {}),
          },
          { kind: "ASN_RECEIVE", referenceType: "asn", referenceId: id },
          this.events,
        );
        await client.query(
          `update inbound.asn_line set received_quantity = received_quantity + $3
            where tenant_id = $1 and id = $2`,
          [tenantId, line.id, request.quantity],
        );
        line.received_quantity += request.quantity;
      }

      const allReceived = lines.every((line) => line.received_quantity >= line.quantity);
      const anyReceived = lines.some((line) => line.received_quantity > 0);
      const status: AsnStatus = allReceived ? "RECEIVED" : anyReceived ? "PARTIAL" : "EXPECTED";
      await client.query(
        `update inbound.asn set status = $3, updated_at = now() where tenant_id = $1 and id = $2`,
        [tenantId, id, status],
      );
    });

    const asn = await this.get(tenantId, id);
    if (!asn) throw new AppError("NOT_FOUND", "asn not found");
    return asn;
  }

  /** Cancel an ASN that has not been fully received. Cancelling twice is a no-op. */
  async cancel(tenantId: string, id: string): Promise<Asn> {
    await withTransaction(this.db, async (client) => {
      const { rows } = await client.query<AsnRow>(
        `select * from inbound.asn where tenant_id = $1 and id = $2 for update`,
        [tenantId, id],
      );
      const asn = rows[0];
      if (!asn) throw new AppError("NOT_FOUND", "asn not found");
      if (asn.status === "RECEIVED") throw new AppError("CONFLICT", "cannot cancel a received asn");
      if (asn.status === "CANCELLED") return;
      await client.query(
        `update inbound.asn set status = 'CANCELLED', updated_at = now() where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
    });

    const asn = await this.get(tenantId, id);
    if (!asn) throw new AppError("NOT_FOUND", "asn not found");
    return asn;
  }

  private async loadLines(db: Db, tenantId: string, asnId: string, forUpdate = false): Promise<AsnLineRow[]> {
    const { rows } = await db.query<AsnLineRow>(
      `select * from inbound.asn_line
        where tenant_id = $1 and asn_id = $2
        order by line_no asc
        ${forUpdate ? "for update" : ""}`,
      [tenantId, asnId],
    );
    return rows;
  }

  private async hydrate(tenantId: string, row: AsnRow, lines: AsnLineRow[]): Promise<Asn> {
    const names = await this.itemNames(tenantId, [...new Set(lines.map((line) => line.item_id))]);
    const totalQuantity = lines.reduce((total, line) => total + line.quantity, 0);
    const receivedQuantity = lines.reduce((total, line) => total + line.received_quantity, 0);
    return {
      ...mapSummary({
        ...row,
        line_count: lines.length,
        total_quantity: totalQuantity,
        received_quantity: receivedQuantity,
      }),
      lines: lines.map((line) => mapLine(line, names.get(line.item_id) ?? line.item_id)),
    };
  }
}
