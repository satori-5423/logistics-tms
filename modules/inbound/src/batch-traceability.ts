import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { toIso } from "./dates.ts";
import type { BatchMovementKind } from "./batch-movements.ts";

/**
 * Read-only batch traceability inside inbound: current stock rows for the batch
 * plus the movement ledger entries recorded by receiving, ASN receipt,
 * adjustments, returns and kit operations.
 */

export const BatchTraceParamSchema = z.object({
  batch: z.string().trim().min(1).max(64),
});
export type BatchTraceParam = z.infer<typeof BatchTraceParamSchema>;

export interface BatchTraceStockLine {
  stockId: string;
  itemId: string;
  itemName: string;
  warehouseId: string;
  batch: string;
  qtyOnHand: number;
  qtyAllocated: number;
  qtyHeld: number;
  qtyAvailable: number;
}

export interface BatchTraceMovement {
  id: string;
  kind: BatchMovementKind;
  itemId: string;
  itemName: string;
  warehouseId: string;
  quantity: number;
  referenceType: string | null;
  referenceId: string | null;
  occurredAt: string;
}

export interface BatchTrace {
  batch: string;
  stock: BatchTraceStockLine[];
  movements: BatchTraceMovement[];
}

interface TraceStockRow {
  id: string;
  warehouse_id: string;
  item_id: string;
  batch: string;
  qty_on_hand: number;
  qty_allocated: number;
  qty_held: number | string;
}

interface TraceMovementRow {
  id: string;
  item_id: string;
  warehouse_id: string;
  quantity: number;
  kind: BatchMovementKind;
  reference_type: string | null;
  reference_id: string | null;
  occurred_at: Date | string;
}

export class BatchTraceService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async trace(tenantId: string, batch: string): Promise<BatchTrace | null> {
    const [{ rows: stockRows }, { rows: movementRows }] = await Promise.all([
      this.db.query<TraceStockRow>(
        `select s.id, s.warehouse_id, s.item_id, s.batch,
                s.qty_on_hand, s.qty_allocated, coalesce(h.held, 0)::int as qty_held
           from inbound.stock s
           left join (
             select stock_id, sum(quantity)::int as held
               from inbound.stock_hold
              where tenant_id = $1 and status = 'ACTIVE'
              group by stock_id
           ) h on h.stock_id = s.id
          where s.tenant_id = $1 and s.batch = $2
          order by s.warehouse_id asc, s.item_id asc`,
        [tenantId, batch],
      ),
      this.db.query<TraceMovementRow>(
        `select id, item_id, warehouse_id, quantity, kind,
                reference_type, reference_id, occurred_at
           from inbound.batch_movement
          where tenant_id = $1 and batch = $2
          order by occurred_at asc, id asc
          limit 1000`,
        [tenantId, batch],
      ),
    ]);

    if (stockRows.length === 0 && movementRows.length === 0) return null;

    const itemIds = new Set<string>();
    for (const row of stockRows) itemIds.add(row.item_id);
    for (const row of movementRows) itemIds.add(row.item_id);
    const names = await this.itemNames(tenantId, [...itemIds]);

    const stock: BatchTraceStockLine[] = stockRows.map((row) => {
      const qtyOnHand = Number(row.qty_on_hand);
      const qtyAllocated = Number(row.qty_allocated);
      const qtyHeld = Number(row.qty_held);
      return {
        stockId: row.id,
        itemId: row.item_id,
        itemName: names.get(row.item_id) ?? row.item_id,
        warehouseId: row.warehouse_id,
        batch: row.batch,
        qtyOnHand,
        qtyAllocated,
        qtyHeld,
        qtyAvailable: qtyOnHand - qtyAllocated - qtyHeld,
      };
    });

    const movements: BatchTraceMovement[] = movementRows.map((row) => ({
      id: row.id,
      kind: row.kind,
      itemId: row.item_id,
      itemName: names.get(row.item_id) ?? row.item_id,
      warehouseId: row.warehouse_id,
      quantity: Number(row.quantity),
      referenceType: row.reference_type,
      referenceId: row.reference_id,
      occurredAt: toIso(row.occurred_at),
    }));

    return { batch, stock, movements };
  }
}
