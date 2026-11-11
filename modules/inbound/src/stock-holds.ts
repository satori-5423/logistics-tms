import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";

/**
 * Stock holds freeze part of a lot's available quantity (for example while a
 * quality inspection or a dispute is open) without removing stock.
 *
 * Availability everywhere is qty_on_hand - qty_allocated - active holds.
 */

export const StockHoldStatusSchema = z.enum(["ACTIVE", "RELEASED"]);
export type StockHoldStatus = z.infer<typeof StockHoldStatusSchema>;

export const CreateStockHoldInputSchema = z.object({
  quantity: z.number().int().positive(),
  reason: z.string().trim().min(1).max(200),
});
export type CreateStockHoldInput = z.infer<typeof CreateStockHoldInputSchema>;

export const ListStockHoldsQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  status: StockHoldStatusSchema.optional(),
});
export type ListStockHoldsQuery = z.infer<typeof ListStockHoldsQuerySchema>;

export interface StockHold {
  id: string;
  stockId: string;
  warehouseId: string;
  itemId: string;
  itemName: string;
  batch: string | null;
  quantity: number;
  reason: string;
  status: StockHoldStatus;
  createdAt: string;
  releasedAt: string | null;
}

interface StockHoldRow {
  id: string;
  stock_id: string;
  warehouse_id: string;
  item_id: string;
  batch: string;
  quantity: number;
  reason: string;
  status: StockHoldStatus;
  created_at: Date | string;
  released_at: Date | string | null;
}

interface LockedStockRow {
  id: string;
  qty_on_hand: number;
  qty_allocated: number;
}

function mapHold(row: StockHoldRow, itemName: string): StockHold {
  return {
    id: row.id,
    stockId: row.stock_id,
    warehouseId: row.warehouse_id,
    itemId: row.item_id,
    itemName,
    batch: row.batch === "" ? null : row.batch,
    quantity: row.quantity,
    reason: row.reason,
    status: row.status,
    createdAt: toIso(row.created_at),
    releasedAt: row.released_at === null ? null : toIso(row.released_at),
  };
}

const HOLD_COLUMNS = `h.id, h.stock_id, s.warehouse_id, s.item_id, s.batch,
  h.quantity, h.reason, h.status, h.created_at, h.released_at`;

export class StockHoldService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async list(tenantId: string, query: ListStockHoldsQuery): Promise<StockHold[]> {
    const { rows } = await this.db.query<StockHoldRow>(
      `select ${HOLD_COLUMNS}
         from inbound.stock_hold h
         join inbound.stock s on s.id = h.stock_id and s.tenant_id = h.tenant_id
        where h.tenant_id = $1
          and ($2::uuid is null or s.warehouse_id = $2)
          and ($3::text is null or h.status = $3)
        order by h.created_at desc, h.id asc
        limit 500`,
      [tenantId, query.warehouseId ?? null, query.status ?? null],
    );
    return this.mapHolds(tenantId, rows);
  }

  /**
   * Freeze part of a lot. The stock row is locked while the current hold total
   * is read and the hold is inserted, so concurrent holds and allocations
   * cannot over-freeze or allocate frozen quantity.
   */
  async create(tenantId: string, stockId: string, input: CreateStockHoldInput): Promise<StockHold> {
    const id = await withTransaction(this.db, async (client) => {
      const { rows } = await client.query<LockedStockRow>(
        `select id, qty_on_hand, qty_allocated
           from inbound.stock
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, stockId],
      );
      const stock = rows[0];
      if (!stock) throw new AppError("NOT_FOUND", "stock not found");

      const { rows: heldRows } = await client.query<{ held: number | string }>(
        `select coalesce(sum(quantity), 0)::int as held
           from inbound.stock_hold
          where tenant_id = $1 and stock_id = $2 and status = 'ACTIVE'`,
        [tenantId, stockId],
      );
      const held = Number(heldRows[0]?.held ?? 0);
      const available = Number(stock.qty_on_hand) - Number(stock.qty_allocated) - held;
      if (input.quantity > available) {
        throw new AppError("UNPROCESSABLE", "hold quantity exceeds available stock", {
          available,
          requested: input.quantity,
        });
      }

      const holdId = randomUUID();
      await client.query(
        `insert into inbound.stock_hold (id, tenant_id, stock_id, quantity, reason)
         values ($1, $2, $3, $4, $5)`,
        [holdId, tenantId, stockId, input.quantity, input.reason],
      );
      return holdId;
    });

    const hold = await this.get(tenantId, id);
    if (!hold) throw new AppError("INTERNAL", "stock hold disappeared after create");
    return hold;
  }

  /** Release a hold. Releasing twice is idempotent. */
  async release(tenantId: string, id: string): Promise<StockHold> {
    await withTransaction(this.db, async (client) => {
      const { rows } = await client.query<{ stock_id: string; status: StockHoldStatus }>(
        `select stock_id, status
           from inbound.stock_hold
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, id],
      );
      const hold = rows[0];
      if (!hold) throw new AppError("NOT_FOUND", "stock hold not found");

      // Lock the stock row too, so allocation/hold creation sees the release
      // in a consistent order.
      await client.query(`select id from inbound.stock where tenant_id = $1 and id = $2 for update`, [
        tenantId,
        hold.stock_id,
      ]);

      if (hold.status === "ACTIVE") {
        await client.query(
          `update inbound.stock_hold
              set status = 'RELEASED', released_at = now()
            where tenant_id = $1 and id = $2`,
          [tenantId, id],
        );
      }
    });

    const hold = await this.get(tenantId, id);
    if (!hold) throw new AppError("NOT_FOUND", "stock hold not found");
    return hold;
  }

  private async get(tenantId: string, id: string): Promise<StockHold | null> {
    const { rows } = await this.db.query<StockHoldRow>(
      `select ${HOLD_COLUMNS}
         from inbound.stock_hold h
         join inbound.stock s on s.id = h.stock_id and s.tenant_id = h.tenant_id
        where h.tenant_id = $1 and h.id = $2`,
      [tenantId, id],
    );
    const row = rows[0];
    if (!row) return null;
    const names = await this.itemNames(tenantId, [row.item_id]);
    return mapHold(row, names.get(row.item_id) ?? row.item_id);
  }

  private async mapHolds(tenantId: string, rows: StockHoldRow[]): Promise<StockHold[]> {
    const names =
      rows.length > 0
        ? await this.itemNames(tenantId, [...new Set(rows.map((row) => row.item_id))])
        : new Map<string, string>();
    return rows.map((row) => mapHold(row, names.get(row.item_id) ?? row.item_id));
  }
}
