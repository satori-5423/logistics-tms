import { describe, expect, it } from "vitest";
import { AssignDriverInputSchema, mapDriverWaybill } from "./waybill-service.ts";

describe("AssignDriverInputSchema", () => {
  it("accepts a driver id or null", () => {
    const driverUserId = "11111111-1111-4111-8111-111111111111";
    expect(AssignDriverInputSchema.parse({ driverUserId })).toEqual({ driverUserId });
    expect(AssignDriverInputSchema.parse({ driverUserId: null })).toEqual({ driverUserId: null });
  });

  it("rejects missing, malformed or extra driver values", () => {
    expect(AssignDriverInputSchema.safeParse({}).success).toBe(false);
    expect(AssignDriverInputSchema.safeParse({ driverUserId: "nope" }).success).toBe(false);
    expect(AssignDriverInputSchema.safeParse({ driverUserId: 42 }).success).toBe(false);
  });
});

describe("mapDriverWaybill", () => {
  const row = {
    id: "22222222-2222-4222-8222-222222222222",
    tenant_id: "33333333-3333-4333-8333-333333333333",
    waybill_no: "WB-2026-000001",
    order_id: "44444444-4444-4444-8444-444444444444",
    customer_id: "55555555-5555-4555-8555-555555555555",
    carrier_id: "66666666-6666-4666-8666-666666666666",
    carrier_name: "Carrier",
    status: "IN_TRANSIT" as const,
    origin_city: "Shanghai",
    destination_city: "Ningbo",
    estimated_delivery: "2026-12-15",
    created_at: new Date("2026-12-13T01:00:00.000Z"),
    selection_strategy: "CALLER",
    selection_reason: "test",
    dangerous_goods: false,
  };

  it("exposes only the driver app fields", () => {
    expect(mapDriverWaybill(row)).toEqual({
      id: row.id,
      waybillNo: row.waybill_no,
      orderId: row.order_id,
      customerId: row.customer_id,
      status: "IN_TRANSIT",
      originCity: "Shanghai",
      destinationCity: "Ningbo",
      estimatedDelivery: "2026-12-15",
      createdAt: "2026-12-13T01:00:00.000Z",
    });
  });
});
