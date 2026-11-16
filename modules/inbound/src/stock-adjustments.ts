import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";
import { recordBatchMovement } from "./batch-movements.ts";

/**
 * Manual stock adjustments. A warehouse user requests a delta with a reason; a
 * second decision approves (applies the delta to qty_on_hand) or rejects it.
 */

export const StockAdjustmentStatusSchema = z.enum(["PENDING", "APPROVED", "REJECTED"]);
export type StockAdjustmentStatus = z.infer<typeof StockAdjustmentStatusSchema>;

export const CreateStockAdjustmentInputSchema = z.object({
  stockId: z.string().uuid(),
  delta: z.number().int().refine((value) => value !== 0, { message: "delta must not be zero" }),
  reason: z.string().trim().min(1).max(200),
});
export type CreateStockAdjustmentInput = z.infer<typeof CreateStockAdjustmentInputSchema>;

export const ListStockAdjustmentsQuerySchema = z.object({
  status: StockAdjustmentStatusSchema.optional(),
  warehouseId: z.string().uuid().optional(),
});
export type ListStockAdjustmentsQuery = z.infer<typeof ListStockAdjustmentsQuerySchema>;

export interface StockAdjustment {
  id: string;
  stockId: string;
  warehouseId: string;
  itemId: string;
  itemName: string;
  batch: string | null;
  delta: number;
  reason: string;
  status: StockAdjustmentStatus;
  requestedBy: string;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

interface StockAdjustmentRow {
  id: string;
  stock_id: string;
  warehouse_id: string;
  item_id: string;
  batch: string;
  delta: number;
  reason: string;
  status: StockAdjustmentStatus;
  requested_by: string;
  decided_by: string | null;
  created_at: Date | string;
  decided_at: Date | string | null;
}

interface LockedAdjustmentRow {
  id: string;
  stock_id: string;
  delta: number;
  status: StockAdjustmentStatus;
}

function mapAdjustment(row: StockAdjustmentRow, itemName: string): StockAdjustment {
  return {
    id: row.id,
    stockId: row.stock_id,
    warehouseId: row.warehouse_id,
    itemId: row.item_id,
    itemName,
    batch: row.batch === "" ? null : row.batch,
    delta: row.delta,
    reason: row.reason,
    status: row.status,
    requestedBy: row.requested_by,
    decidedBy: row.decided_by,
    createdAt: toIso(row.created_at),
    decidedAt: row.decided_at === null ? null : toIso(row.decided_at),
  };
}

const ADJUSTMENT_COLUMNS = `a.id, a.stock_id, s.warehouse_id, s.item_id, s.batch,
  a.delta, a.reason, a.status, a.requested_by, a.decided_by, a.created_at, a.decided_at`;

export class StockAdjustmentService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async list(tenantId: string, query: ListStockAdjustmentsQuery): Promise<StockAdjustment[]> {
    const { rows } = await this.db.query<StockAdjustmentRow>(
      `select ${ADJUSTMENT_COLUMNS}
         from inbound.stock_adjustment a
         join inbound.stock s on s.id = a.stock_id and s.tenant_id = a.tenant_id
        where a.tenant_id = $1
          and ($2::text is null or a.status = $2)
          and ($3::uuid is null or s.warehouse_id = $3)
        order by a.created_at desc, a.id asc
        limit 500`,
      [tenantId, query.status ?? null, query.warehouseId ?? null],
    );
    return this.mapAdjustments(tenantId, rows);
  }

  /** Request a PENDING adjustment; stock does not change until approval. */
  async create(
    tenantId: string,
    input: CreateStockAdjustmentInput,
    requestedBy: string,
  ): Promise<StockAdjustment> {
    const { rows } = await this.db.query<{ id: string }>(
      `select id from inbound.stock where tenant_id = $1 and id = $2`,
      [tenantId, input.stockId],
    );
    if (!rows[0]) throw new AppError("NOT_FOUND", "stock not found");

    const id = randomUUID();
    try {
      await this.db.query(
        `insert into inbound.stock_adjustment
           (id, tenant_id, stock_id, delta, reason, requested_by)
         values ($1, $2, $3, $4, $5, $6)`,
        [id, tenantId, input.stockId, input.delta, input.reason, requestedBy],
      );
    } catch (error) {
      // Stock deleted between the check and the insert.
      if ((error as { code?: string } | null)?.code === "23503") {
        throw new AppError("NOT_FOUND", "stock not found");
      }
      throw error;
    }

    const adjustment = await this.get(tenantId, id);
    if (!adjustment) throw new AppError("INTERNAL", "stock adjustment disappeared after create");
    return adjustment;
  }

  /**
   * Approve a PENDING adjustment and apply its delta in the same transaction.
   * Negative deltas cannot drive availability below zero (allocated quantity and
   * active holds must remain covered).
   */
  async approve(tenantId: string, id: string, decidedBy: string): Promise<StockAdjustment> {
    await withTransaction(this.db, async (client) => {
      const adjustment = await this.lock(client, tenantId, id);
      if (!adjustment) throw new AppError("NOT_FOUND", "stock adjustment not found");
      if (adjustment.status !== "PENDING") {
        throw new AppError("CONFLICT", "stock adjustment is already decided");
      }

      const { rows } = await client.query<{
        qty_on_hand: number;
        qty_allocated: number;
        batch: string;
        item_id: string;
        warehouse_id: string;
      }>(
        `select qty_on_hand, qty_allocated, batch, item_id, warehouse_id
           from inbound.stock
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, adjustment.stock_id],
      );
      const stock = rows[0];
      if (!stock) throw new AppError("NOT_FOUND", "stock not found");

      if (adjustment.delta < 0) {
        const held = await this.activeHeld(client, tenantId, adjustment.stock_id);
        const available = Number(stock.qty_on_hand) - Number(stock.qty_allocated) - held;
        if (available + adjustment.delta < 0) {
          throw new AppError("UNPROCESSABLE", "adjustment would make available quantity negative", {
            available,
            delta: adjustment.delta,
          });
        }
      }

      await client.query(
        `update inbound.stock set qty_on_hand = qty_on_hand + $3
          where tenant_id = $1 and id = $2`,
        [tenantId, adjustment.stock_id, adjustment.delta],
      );
      await recordBatchMovement(client, {
        tenantId,
        batch: stock.batch,
        itemId: stock.item_id,
        warehouseId: stock.warehouse_id,
        quantity: adjustment.delta,
        kind: "ADJUSTMENT",
        referenceType: "stock_adjustment",
        referenceId: id,
      });
      await client.query(
        `update inbound.stock_adjustment
            set status = 'APPROVED', decided_by = $3, decided_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, id, decidedBy],
      );
    });

    const adjustment = await this.get(tenantId, id);
    if (!adjustment) throw new AppError("NOT_FOUND", "stock adjustment not found");
    return adjustment;
  }

  /** Reject a PENDING adjustment. Stock does not change. */
  async reject(tenantId: string, id: string, decidedBy: string): Promise<StockAdjustment> {
    await withTransaction(this.db, async (client) => {
      const adjustment = await this.lock(client, tenantId, id);
      if (!adjustment) throw new AppError("NOT_FOUND", "stock adjustment not found");
      if (adjustment.status !== "PENDING") {
        throw new AppError("CONFLICT", "stock adjustment is already decided");
      }
      await client.query(
        `update inbound.stock_adjustment
            set status = 'REJECTED', decided_by = $3, decided_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, id, decidedBy],
      );
    });

    const adjustment = await this.get(tenantId, id);
    if (!adjustment) throw new AppError("NOT_FOUND", "stock adjustment not found");
    return adjustment;
  }

  private async lock(
    client: Db,
    tenantId: string,
    id: string,
  ): Promise<LockedAdjustmentRow | null> {
    const { rows } = await client.query<LockedAdjustmentRow>(
      `select id, stock_id, delta, status
         from inbound.stock_adjustment
        where tenant_id = $1 and id = $2
        for update`,
      [tenantId, id],
    );
    return rows[0] ?? null;
  }

  private async activeHeld(client: Db, tenantId: string, stockId: string): Promise<number> {
    const { rows } = await client.query<{ held: number | string }>(
      `select coalesce(sum(quantity), 0)::int as held
         from inbound.stock_hold
        where tenant_id = $1 and stock_id = $2 and status = 'ACTIVE'`,
      [tenantId, stockId],
    );
    return Number(rows[0]?.held ?? 0);
  }

  private async get(tenantId: string, id: string): Promise<StockAdjustment | null> {
    const { rows } = await this.db.query<StockAdjustmentRow>(
      `select ${ADJUSTMENT_COLUMNS}
         from inbound.stock_adjustment a
         join inbound.stock s on s.id = a.stock_id and s.tenant_id = a.tenant_id
        where a.tenant_id = $1 and a.id = $2`,
      [tenantId, id],
    );
    const row = rows[0];
    if (!row) return null;
    const names = await this.itemNames(tenantId, [row.item_id]);
    return mapAdjustment(row, names.get(row.item_id) ?? row.item_id);
  }

  private async mapAdjustments(
    tenantId: string,
    rows: StockAdjustmentRow[],
  ): Promise<StockAdjustment[]> {
    const names =
      rows.length > 0
        ? await this.itemNames(tenantId, [...new Set(rows.map((row) => row.item_id))])
        : new Map<string, string>();
    return rows.map((row) => mapAdjustment(row, names.get(row.item_id) ?? row.item_id));
  }
}
