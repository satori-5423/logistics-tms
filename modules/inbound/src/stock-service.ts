import { randomUUID } from "node:crypto";
import type { Db, Stock, StockCheckResult, StockLineInput, StockPort } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import {
  allocatedQuantity,
  DEFAULT_ALLOCATION_STRATEGY,
  planAllocation,
  type AllocatableLot,
  type AllocationPick,
  type AllocationStrategy,
} from "./allocation-policy.ts";
import { dateOnly } from "./dates.ts";

interface StockRow {
  id: string;
  warehouse_id: string;
  item_id: string;
  batch: string;
  expiry_date: Date | string | null;
  created_at: Date | string;
  qty_on_hand: number;
  qty_allocated: number;
  /** Present only on queries that join active holds. */
  qty_held?: number | string;
}

interface LotRow {
  id: string;
  expiry_date: Date | string | null;
  created_at: Date | string;
  available: number | string;
}

interface AllocationRow {
  stock_id: string;
  quantity: number | string;
}

function epochMillis(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

export type ReceiveStockInput = Parameters<StockPort["receiveStock"]>[0];

function mapStockRow(row: StockRow, itemName: string): Stock {
  const held = Number(row.qty_held ?? 0);
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    itemId: row.item_id,
    itemName,
    batch: row.batch === "" ? null : row.batch,
    expiryDate: dateOnly(row.expiry_date),
    qtyOnHand: row.qty_on_hand,
    qtyAllocated: row.qty_allocated,
    qtyAvailable: row.qty_on_hand - row.qty_allocated - held,
  };
}

/**
 * Write received stock using `db`. When `db` is a transaction client the write
 * commits/rolls back with the caller (used by ASN returns/disposition), while
 * `StockService.receiveStock` passes the shared pool.
 */
export async function receiveStockIn(
  db: Db,
  itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  input: ReceiveStockInput,
): Promise<Stock> {
  const batch = input.batch ?? "";
  const { rows } = await db.query<StockRow>(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, expiry_date, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (tenant_id, warehouse_id, item_id, batch)
     do update set qty_on_hand = inbound.stock.qty_on_hand + excluded.qty_on_hand,
                   expiry_date = coalesce(excluded.expiry_date, inbound.stock.expiry_date)
     returning *`,
    [
      randomUUID(),
      input.tenantId,
      input.warehouseId,
      input.itemId,
      batch,
      input.expiryDate ?? null,
      input.quantity,
    ],
  );
  const row = rows[0]!;
  const { rows: heldRows } = await db.query<{ held: number | string }>(
    `select coalesce(sum(quantity), 0)::int as held
       from inbound.stock_hold
      where tenant_id = $1 and stock_id = $2 and status = 'ACTIVE'`,
    [input.tenantId, row.id],
  );
  const names = await itemNames(input.tenantId, [row.item_id]);
  return mapStockRow(
    { ...row, qty_held: heldRows[0]?.held ?? 0 },
    names.get(row.item_id) ?? row.item_id,
  );
}

export class StockService implements StockPort {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async receiveStock(input: ReceiveStockInput): Promise<Stock> {
    return receiveStockIn(this.db, this.itemNames, input);
  }

  async checkAvailability(
    tenantId: string,
    warehouseId: string,
    lines: StockLineInput[],
  ): Promise<StockCheckResult> {
    const shortages: StockCheckResult["shortages"] = [];
    for (const line of lines) {
      const { rows } = await this.db.query<{ available: string }>(
        `select coalesce(sum(s.qty_on_hand - s.qty_allocated - coalesce(h.held, 0)), 0)::text as available
           from inbound.stock s
           left join (
             select stock_id, sum(quantity)::int as held
               from inbound.stock_hold
              where tenant_id = $1 and status = 'ACTIVE'
              group by stock_id
           ) h on h.stock_id = s.id
          where s.tenant_id = $1 and s.warehouse_id = $2 and s.item_id = $3
            and ($4 = '' or s.batch = $4)`,
        [tenantId, warehouseId, line.itemId, line.batch ?? ""],
      );
      const available = Number(rows[0]?.available ?? 0);
      if (available < line.quantity) {
        shortages.push({ itemId: line.itemId, requested: line.quantity, available });
      }
    }
    return { ok: shortages.length === 0, shortages };
  }

  /**
   * Allocate stock for an order. A line that names a batch is served only from
   * that batch; otherwise lots are chosen first-expired, first-out.
   *
   * Candidate lots are locked with `order by id for update`: the lock order is
   * identical in every transaction, so two concurrent allocations cannot
   * overwrite each other or deadlock on the same item. The FEFO decision itself
   * is made by `planAllocation` from the locked, fully refreshed lot rows.
   */
  async allocate(tenantId: string, orderId: string, warehouseId: string, lines: StockLineInput[]): Promise<void> {
    await withTransaction(this.db, async (client) => {
      await this.releaseIn(client, tenantId, orderId);
      const strategy = await this.resolveAllocationStrategy(client, tenantId, warehouseId);
      for (const line of lines) {
        const { rows } = await client.query<LotRow>(
          `select s.id, s.expiry_date, s.created_at,
                  (s.qty_on_hand - s.qty_allocated - coalesce(h.held, 0)) as available
             from inbound.stock s
             left join (
               select stock_id, sum(quantity)::int as held
                 from inbound.stock_hold
                where tenant_id = $1 and status = 'ACTIVE'
                group by stock_id
             ) h on h.stock_id = s.id
            where s.tenant_id = $1 and s.warehouse_id = $2 and s.item_id = $3
              and ($4 = '' or s.batch = $4)
              and s.qty_on_hand - s.qty_allocated - coalesce(h.held, 0) > 0
            order by s.id
            for update of s`,
          [tenantId, warehouseId, line.itemId, line.batch ?? ""],
        );
        const lots: AllocatableLot[] = rows.map((row) => ({
          id: row.id,
          receivedAt: epochMillis(row.created_at),
          expiryDate: dateOnly(row.expiry_date),
          available: Number(row.available),
        }));
        const picks = planAllocation(lots, line.quantity, strategy);
        await this.applyPicks(client, tenantId, orderId, picks, line.itemId, line.quantity);
      }
    });
  }

  async commit(tenantId: string, orderId: string): Promise<void> {
    await withTransaction(this.db, async (client) => {
      const { rows } = await client.query<{ stock_id: string; quantity: number }>(
        `select stock_id, quantity from inbound.allocation where tenant_id = $1 and order_id = $2`,
        [tenantId, orderId],
      );
      for (const row of rows) {
        await client.query(
          `update inbound.stock
              set qty_on_hand = qty_on_hand - $2,
                  qty_allocated = qty_allocated - $2
            where id = $1`,
          [row.stock_id, row.quantity],
        );
      }
      await client.query(`delete from inbound.allocation where tenant_id = $1 and order_id = $2`, [
        tenantId,
        orderId,
      ]);
    });
  }

  async release(tenantId: string, orderId: string): Promise<void> {
    await withTransaction(this.db, async (client) => {
      await this.releaseIn(client, tenantId, orderId);
    });
  }

  /** Warehouse override first, then the tenant default, then FEFO. */
  private async resolveAllocationStrategy(
    client: Db,
    tenantId: string,
    warehouseId: string,
  ): Promise<AllocationStrategy> {
    const { rows } = await client.query<{ strategy: AllocationStrategy }>(
      `select strategy from inbound.allocation_policy
        where tenant_id = $1 and (warehouse_id = $2 or warehouse_id is null)
        order by warehouse_id nulls last
        limit 1`,
      [tenantId, warehouseId],
    );
    return rows[0]?.strategy ?? DEFAULT_ALLOCATION_STRATEGY;
  }

  private async applyPicks(
    client: Db,
    tenantId: string,
    orderId: string,
    picks: AllocationPick[],
    itemId: string,
    requested: number,
  ): Promise<void> {
    const planned = allocatedQuantity(picks);
    for (const pick of picks) {
      const updated = await client.query(
        `update inbound.stock s set qty_allocated = s.qty_allocated + $2
          where s.id = $1
            and s.qty_allocated + $2 <= s.qty_on_hand - coalesce((
              select sum(h.quantity)::int
                from inbound.stock_hold h
               where h.tenant_id = $3 and h.stock_id = s.id and h.status = 'ACTIVE'
            ), 0)`,
        [pick.lotId, pick.quantity, tenantId],
      );
      if (updated.rowCount === 0) {
        throw new AppError("CONFLICT", "stock changed during allocation", { stockId: pick.lotId });
      }
      await client.query(
        `insert into inbound.allocation (id, tenant_id, order_id, stock_id, quantity)
         values ($1, $2, $3, $4, $5)`,
        [randomUUID(), tenantId, orderId, pick.lotId, pick.quantity],
      );
    }
    if (planned < requested) {
      throw new AppError("UNPROCESSABLE", "insufficient stock during allocation", {
        itemId,
        missing: requested - planned,
      });
    }
  }

  /**
   * Release every allocation of an order. Rows are visited in stock id order so
   * concurrent release/allocate transactions take stock locks in the same
   * order.
   */
  private async releaseIn(client: Db, tenantId: string, orderId: string): Promise<void> {
    const { rows } = await client.query<AllocationRow>(
      `select stock_id, sum(quantity)::int as quantity
         from inbound.allocation
        where tenant_id = $1 and order_id = $2
        group by stock_id
        order by stock_id`,
      [tenantId, orderId],
    );
    for (const row of rows) {
      await client.query(
        `update inbound.stock set qty_allocated = greatest(0, qty_allocated - $2) where id = $1`,
        [row.stock_id, Number(row.quantity)],
      );
    }
    await client.query(`delete from inbound.allocation where tenant_id = $1 and order_id = $2`, [
      tenantId,
      orderId,
    ]);
  }

  async listStock(tenantId: string, warehouseId?: string): Promise<Stock[]> {
    const { rows } = await this.db.query<StockRow>(
      `select s.*, coalesce(h.held, 0)::int as qty_held
         from inbound.stock s
         left join (
           select stock_id, sum(quantity)::int as held
             from inbound.stock_hold
            where tenant_id = $1 and status = 'ACTIVE'
            group by stock_id
         ) h on h.stock_id = s.id
        where s.tenant_id = $1 and ($2::uuid is null or s.warehouse_id = $2)
        order by s.created_at desc limit 500`,
      [tenantId, warehouseId ?? null],
    );
    const names = await this.itemNames(
      tenantId,
      [...new Set(rows.map((r) => r.item_id))],
    );
    return rows.map((row) => mapStockRow(row, names.get(row.item_id) ?? row.item_id));
  }

}
