import { describe, expect, it } from "vitest";
import type { Charge, Order, Page, Stock, Waybill } from "@logistics/contracts";
import { isActiveWaybill, summarizeDashboard } from "./dashboard.ts";

function order(id: string, status: Order["status"] = "CREATED"): Order {
  return {
    id,
    reference: `ORD-${id}`,
    customerId: "customer-1",
    customerName: "Customer",
    warehouseId: "warehouse-1",
    warehouseName: "Warehouse",
    status,
    requestedDate: null,
    remark: null,
    lineCount: 1,
    waybillNo: null,
    lines: [],
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
  } as Order;
}

function waybill(status: Waybill["status"]): Waybill {
  return { status } as Waybill;
}

function stock(qtyAvailable: number): Stock {
  return { qtyAvailable } as Stock;
}

function charge(): Charge {
  return { amount: { amount: 1000, currency: "USD" } } as Charge;
}

describe("summarizeDashboard", () => {
  it("returns zeroed metrics when no data is available", () => {
    expect(summarizeDashboard()).toEqual({
      orderTotal: 0,
      activeWaybills: 0,
      availableStock: 0,
      chargeCount: 0,
      recentOrders: [],
    });
  });

  it("keeps the page total but only shows the newest orders", () => {
    const orders: Page<Order> = {
      items: [order("1"), order("2"), order("3")],
      page: 1,
      pageSize: 3,
      total: 42,
    };
    const summary = summarizeDashboard({ orders, recentLimit: 2 });
    expect(summary.orderTotal).toBe(42);
    expect(summary.recentOrders.map((row) => row.id)).toEqual(["1", "2"]);
  });

  it("counts only waybills that are still active", () => {
    expect(isActiveWaybill(waybill("IN_TRANSIT"))).toBe(true);
    expect(isActiveWaybill(waybill("DELIVERED"))).toBe(false);
    const summary = summarizeDashboard({
      waybills: [waybill("IN_TRANSIT"), waybill("DELIVERED"), waybill("EXCEPTION")],
    });
    expect(summary.activeWaybills).toBe(2);
  });

  it("sums available stock and counts charges", () => {
    const summary = summarizeDashboard({
      stock: [stock(10), stock(7), stock(-2)],
      charges: [charge(), charge()],
    });
    expect(summary.availableStock).toBe(15);
    expect(summary.chargeCount).toBe(2);
  });
});
