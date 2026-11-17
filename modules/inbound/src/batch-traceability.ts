import { z } from "zod";
import type { Db, OutboundPort, ShipmentStatus, TrackingEvent, TrackingPort } from "@logistics/contracts";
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

export interface BatchTraceShipment {
  orderId: string;
  shipmentId: string | null;
  waybillNo: string | null;
  status: ShipmentStatus | null;
  events: TrackingEvent[];
  reason: string | null;
}

export interface BatchTrace {
  batch: string;
  stock: BatchTraceStockLine[];
  movements: BatchTraceMovement[];
  shipments: BatchTraceShipment[];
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

export const SHIPMENT_NOT_FOUND_REASON = "shipment not found";
export const WAYBILL_NOT_ASSIGNED_REASON = "waybill not assigned";

/** Tracking events are returned newest-first by the port; keep 200 latest, oldest-first. */
export function normalizeTrackingEvents(events: TrackingEvent[]): TrackingEvent[] {
  return [...events]
    .sort((a, b) => {
      const byTime = Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
      if (byTime !== 0) return byTime;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(-200);
}

export class BatchTraceService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
    private readonly outbound: OutboundPort,
    private readonly tracking: TrackingPort,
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

    const shipments = await this.shipmentsFor(tenantId, movements);
    return { batch, stock, movements, shipments };
  }

  private async shipmentsFor(
    tenantId: string,
    movements: BatchTraceMovement[],
  ): Promise<BatchTraceShipment[]> {
    const orderIds = [
      ...new Set(
        movements
          .filter(
            (movement) =>
              movement.kind === "ALLOCATION_COMMIT" &&
              movement.referenceType === "order" &&
              movement.referenceId !== null,
          )
          .map((movement) => movement.referenceId!),
      ),
    ];
    if (orderIds.length === 0) return [];

    const shipments = await this.outbound.list(tenantId);
    const wanted = new Set(orderIds);
    const byOrder = new Map<string, typeof shipments>();
    for (const shipment of shipments) {
      if (!wanted.has(shipment.orderId)) continue;
      const group = byOrder.get(shipment.orderId) ?? [];
      group.push(shipment);
      byOrder.set(shipment.orderId, group);
    }

    const result: BatchTraceShipment[] = [];
    for (const orderId of orderIds) {
      const matches = byOrder.get(orderId) ?? [];
      if (matches.length === 0) {
        result.push({
          orderId,
          shipmentId: null,
          waybillNo: null,
          status: null,
          events: [],
          reason: SHIPMENT_NOT_FOUND_REASON,
        });
        continue;
      }
      for (const shipment of matches) {
        if (!shipment.waybillNo) {
          result.push({
            orderId,
            shipmentId: shipment.id,
            waybillNo: null,
            status: shipment.status,
            events: [],
            reason: WAYBILL_NOT_ASSIGNED_REASON,
          });
          continue;
        }
        const events = await this.tracking.listEvents(tenantId, shipment.waybillNo);
        result.push({
          orderId,
          shipmentId: shipment.id,
          waybillNo: shipment.waybillNo,
          status: shipment.status,
          events: normalizeTrackingEvents(events),
          reason: null,
        });
      }
    }
    return result;
  }
}
