import type { Charge, Order, Page, Stock, Waybill } from "@logistics/contracts";

const ACTIVE_WAYBILL_STATUSES: ReadonlySet<Waybill["status"]> = new Set([
  "CREATED",
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "EXCEPTION",
]);

export interface DashboardInput {
  orders?: Page<Order>;
  waybills?: Waybill[];
  stock?: Stock[];
  charges?: Charge[];
  recentLimit?: number;
}

export interface DashboardSummary {
  orderTotal: number;
  activeWaybills: number;
  availableStock: number;
  chargeCount: number;
  recentOrders: Order[];
}

/** A waybill is active until it is delivered (or no longer relevant). */
export function isActiveWaybill(waybill: Waybill): boolean {
  return ACTIVE_WAYBILL_STATUSES.has(waybill.status);
}

/**
 * The dashboard reuses the existing list endpoints, so the summary is derived
 * from whatever those endpoints returned instead of a dedicated contract.
 */
export function summarizeDashboard(input: DashboardInput = {}): DashboardSummary {
  const recentLimit = Math.max(0, input.recentLimit ?? 5);
  return {
    orderTotal: input.orders?.total ?? 0,
    activeWaybills: input.waybills?.filter(isActiveWaybill).length ?? 0,
    availableStock: input.stock?.reduce((total, row) => total + row.qtyAvailable, 0) ?? 0,
    chargeCount: input.charges?.length ?? 0,
    recentOrders: input.orders?.items.slice(0, recentLimit) ?? [],
  };
}
