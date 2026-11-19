import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  allocatedQuantity,
  planAllocation,
  type AllocatableLot,
  type AllocationStrategy,
} from "./allocation-policy.ts";
import { recordBatchMovement, type BatchMovementKind } from "./batch-movements.ts";
import { dateOnly } from "./dates.ts";

export interface ConsumeStockMovement {
  kind: BatchMovementKind;
  referenceType?: string;
  referenceId?: string;
}

export interface ConsumeStockOptions {
  /** Restrict consumption to one batch; empty means any batch. */
  batch?: string;
  movement: ConsumeStockMovement;
}

export interface ConsumedLot {
  lotId: string;
  batch: string;
  quantity: number;
}

/**
 * Consume an item's available stock across lots, respecting the allocation
 * strategy, allocations and active holds, and record negative batch movements.
 */
export async function consumeStockIn(
  db: Db,
  tenantId: string,
  warehouseId: string,
  itemId: string,
  quantity: number,
  strategy: AllocationStrategy,
  options: ConsumeStockOptions,
): Promise<ConsumedLot[]> {
  const { rows } = await db.query<{
    id: string;
    batch: string;
    expiry_date: Date | string | null;
    created_at: Date | string;
    available: number | string;
  }>(
    `select s.id, s.batch, s.expiry_date, s.created_at,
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
    [tenantId, warehouseId, itemId, options.batch ?? ""],
  );
  const batchByLot = new Map(rows.map((row) => [row.id, row.batch]));
  const lots: AllocatableLot[] = rows.map((row) => ({
    id: row.id,
    receivedAt: row.created_at instanceof Date ? row.created_at.getTime() : Date.parse(row.created_at),
    expiryDate: dateOnly(row.expiry_date),
    available: Number(row.available),
  }));
  const picks = planAllocation(lots, quantity, strategy);
  if (allocatedQuantity(picks) < quantity) {
    throw new AppError("UNPROCESSABLE", "insufficient stock", {
      itemId,
      requested: quantity,
      available: lots.reduce((total, lot) => total + lot.available, 0),
    });
  }

  const consumed: ConsumedLot[] = [];
  for (const pick of picks) {
    const updated = await db.query(
      `update inbound.stock s set qty_on_hand = s.qty_on_hand - $2
        where s.id = $1
          and s.qty_on_hand - s.qty_allocated - coalesce((
            select sum(quantity)::int
              from inbound.stock_hold
             where tenant_id = $3 and stock_id = s.id and status = 'ACTIVE'
          ), 0) >= $2`,
      [pick.lotId, pick.quantity, tenantId],
    );
    if (updated.rowCount === 0) {
      throw new AppError("CONFLICT", "stock changed during consumption", { stockId: pick.lotId });
    }
    const batch = batchByLot.get(pick.lotId) ?? "";
    await recordBatchMovement(db, {
      tenantId,
      batch,
      itemId,
      warehouseId,
      quantity: -pick.quantity,
      kind: options.movement.kind,
      ...(options.movement.referenceType ? { referenceType: options.movement.referenceType } : {}),
      ...(options.movement.referenceId ? { referenceId: options.movement.referenceId } : {}),
    });
    consumed.push({ lotId: pick.lotId, batch, quantity: pick.quantity });
  }
  return consumed;
}
