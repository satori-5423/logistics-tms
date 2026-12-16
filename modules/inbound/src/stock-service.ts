import { randomUUID } from "node:crypto";
import type { Db, EventBus, Stock, StockCheckResult, StockLineInput, StockPort } from "@logistics/contracts";
import { AppError, EventPayloads } from "@logistics/contracts";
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
import { recordBatchMovement, type BatchMovementKind } from "./batch-movements.ts";

interface StockRow {
  id: string;
  warehouse_id: string;
  item_id: string;
  batch: string;
  expiry_date: Date | string | null;
  location_id: string | null;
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

function epochMillis(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

const DEFAULT_ALLOCATION_TTL_MINUTES = 30;

/** Allocation TTL in minutes, overridable with ALLOCATION_TTL_MINUTES. */
export function allocationTtlMinutes(): number {
  const raw = Number(process.env["ALLOCATION_TTL_MINUTES"] ?? DEFAULT_ALLOCATION_TTL_MINUTES);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_ALLOCATION_TTL_MINUTES;
  return Math.floor(raw);
}

export interface AllocationReleaseSummary {
  /** Number of allocation rows released. */
  lines: number;
  /** Total quantity released back to availability. */
  quantity: number;
}

export type ReceiveStockInput = Parameters<StockPort["receiveStock"]>[0];

export interface ReceiveStockMovement {
  kind: BatchMovementKind;
  referenceType?: string;
  referenceId?: string;
}

function mapStockRow(row: StockRow, itemName: string): Stock {
  const held = Number(row.qty_held ?? 0);
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    itemId: row.item_id,
    itemName,
    batch: row.batch === "" ? null : row.batch,
    expiryDate: dateOnly(row.expiry_date),
    locationId: row.location_id,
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
  movement?: ReceiveStockMovement,
  events?: EventBus,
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
  await recordBatchMovement(db, {
    tenantId: input.tenantId,
    batch,
    itemId: input.itemId,
    warehouseId: input.warehouseId,
    quantity: input.quantity,
    kind: movement?.kind ?? "RECEIVE",
    ...(movement?.referenceType ? { referenceType: movement.referenceType } : {}),
    ...(movement?.referenceId ? { referenceId: movement.referenceId } : {}),
  });
  const { rows: heldRows } = await db.query<{ held: number | string }>(
    `select coalesce(sum(quantity), 0)::int as held
       from inbound.stock_hold
      where tenant_id = $1 and stock_id = $2 and status = 'ACTIVE'`,
    [input.tenantId, row.id],
  );
  const names = await itemNames(input.tenantId, [row.item_id]);
  const stock = mapStockRow(
    { ...row, qty_held: heldRows[0]?.held ?? 0 },
    names.get(row.item_id) ?? row.item_id,
  );
  if (events) {
    await events.publish(db, {
      name: "stock.received",
      tenantId: input.tenantId,
      payload: EventPayloads["stock.received"].parse({
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        quantity: input.quantity,
        ...(batch ? { batch } : {}),
        ...(input.expiryDate ? { expiryDate: input.expiryDate } : {}),
      }),
    });
  }
  return stock;
}

interface AllocationRowForRelease {
  id: string;
  stock_id: string;
  quantity: number | string;
}

/**
 * Release allocations selected by order or expiry. Rows are locked and visited
 * in stock id order so concurrent release/allocate transactions take stock
 * locks consistently. The same helper backs `release(order)` and the expired
 * allocation endpoint.
 */
async function releaseAllocationsIn(
  db: Db,
  tenantId: string,
  filter: { orderId?: string; expired?: boolean },
): Promise<AllocationReleaseSummary> {
  const params: unknown[] = [tenantId];
  const conditions = ["tenant_id = $1"];
  if (filter.orderId) {
    params.push(filter.orderId);
    conditions.push(`order_id = $${params.length}`);
  }
  if (filter.expired) conditions.push("expires_at <= now()");

  const { rows } = await db.query<AllocationRowForRelease>(
    `select id, stock_id, quantity
       from inbound.allocation
      where ${conditions.join(" and ")}
      order by stock_id asc, id asc
      for update`,
    params,
  );

  const byStock = new Map<string, number>();
  let quantity = 0;
  for (const row of rows) {
    const rowQuantity = Number(row.quantity);
    quantity += rowQuantity;
    byStock.set(row.stock_id, (byStock.get(row.stock_id) ?? 0) + rowQuantity);
  }
  for (const [stockId, released] of byStock) {
    await db.query(
      `update inbound.stock set qty_allocated = greatest(0, qty_allocated - $2) where id = $1`,
      [stockId, released],
    );
  }
  if (rows.length > 0) {
    await db.query(
      `delete from inbound.allocation where ${conditions.join(" and ")}`,
      params,
    );
  }
  return { lines: rows.length, quantity };
}

/** Release every allocation whose expires_at is in the past. Idempotent. */
export async function releaseExpiredAllocations(
  db: Db,
  tenantId: string,
): Promise<AllocationReleaseSummary> {
  return withTransaction(db, (client) => releaseAllocationsIn(client, tenantId, { expired: true }));
}

/** Warehouse override first, then the tenant default, then FEFO. */
export async function resolveAllocationStrategyIn(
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

/** List stock, optionally filtered by warehouse and/or location. */
export async function listStockIn(
  db: Db,
  itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  tenantId: string,
  warehouseId?: string,
  locationId?: string,
): Promise<Stock[]> {
  const { rows } = await db.query<StockRow>(
    `select s.*, coalesce(h.held, 0)::int as qty_held
       from inbound.stock s
       left join (
         select stock_id, sum(quantity)::int as held
           from inbound.stock_hold
          where tenant_id = $1 and status = 'ACTIVE'
          group by stock_id
       ) h on h.stock_id = s.id
      where s.tenant_id = $1
        and ($2::uuid is null or s.warehouse_id = $2)
        and ($3::uuid is null or s.location_id = $3)
      order by s.created_at desc limit 500`,
    [tenantId, warehouseId ?? null, locationId ?? null],
  );
  const names = await itemNames(tenantId, [...new Set(rows.map((row) => row.item_id))]);
  return rows.map((row) => mapStockRow(row, names.get(row.item_id) ?? row.item_id));
}

export class StockService implements StockPort {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
    private readonly events?: EventBus,
  ) {}

  async receiveStock(input: ReceiveStockInput): Promise<Stock> {
    return withTransaction(this.db, (client) =>
      receiveStockIn(client, this.itemNames, input, undefined, this.events),
    );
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
      const strategy = await resolveAllocationStrategyIn(client, tenantId, warehouseId);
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
      const { rows } = await client.query<{
        stock_id: string;
        quantity: number;
        batch: string;
        item_id: string;
        warehouse_id: string;
      }>(
        `select a.stock_id, a.quantity, s.batch, s.item_id, s.warehouse_id
           from inbound.allocation a
           join inbound.stock s on s.id = a.stock_id and s.tenant_id = a.tenant_id
          where a.tenant_id = $1 and a.order_id = $2
          order by a.stock_id asc, a.id asc
          for update of a`,
        [tenantId, orderId],
      );
      for (const row of rows) {
        const quantity = Number(row.quantity);
        await client.query(
          `update inbound.stock
              set qty_on_hand = qty_on_hand - $2,
                  qty_allocated = qty_allocated - $2
            where id = $1`,
          [row.stock_id, quantity],
        );
        await recordBatchMovement(client, {
          tenantId,
          batch: row.batch,
          itemId: row.item_id,
          warehouseId: row.warehouse_id,
          quantity: -quantity,
          kind: "ALLOCATION_COMMIT",
          referenceType: "order",
          referenceId: orderId,
        });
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
        `insert into inbound.allocation
           (id, tenant_id, order_id, stock_id, quantity, expires_at)
         values ($1, $2, $3, $4, $5, now() + make_interval(mins => $6))`,
        [randomUUID(), tenantId, orderId, pick.lotId, pick.quantity, allocationTtlMinutes()],
      );
    }
    if (planned < requested) {
      throw new AppError("UNPROCESSABLE", "insufficient stock during allocation", {
        itemId,
        missing: requested - planned,
      });
    }
  }

  private async releaseIn(client: Db, tenantId: string, orderId: string): Promise<void> {
    await releaseAllocationsIn(client, tenantId, { orderId });
  }

  async listStock(tenantId: string, warehouseId?: string): Promise<Stock[]> {
    return listStockIn(this.db, this.itemNames, tenantId, warehouseId);
  }

  /** True when a dock appointment or return receipt in the tenant references the customer. */
  async hasCustomerReferences(tenantId: string, customerId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ referenced: boolean }>(
      `select (
         exists (
           select 1
             from inbound.dock_appointment
            where tenant_id = $1 and customer_id = $2
         )
         or exists (
           select 1
             from inbound.return_receipt
            where tenant_id = $1 and customer_id = $2
         )
       ) as referenced`,
      [tenantId, customerId],
    );
    return rows[0]?.referenced === true;
  }
}
