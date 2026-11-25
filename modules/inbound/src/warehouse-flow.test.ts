import { describe, expect, it } from "vitest";
import { WarehouseFlowQuerySchema } from "./warehouse-flow.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

describe("WarehouseFlowQuerySchema", () => {
  it("accepts a date range with an optional warehouse", () => {
    expect(WarehouseFlowQuerySchema.parse({ from: "2026-12-01", to: "2026-12-12" })).toEqual({
      from: "2026-12-01",
      to: "2026-12-12",
    });
    expect(
      WarehouseFlowQuerySchema.parse({ from: "2026-12-12", to: "2026-12-12", warehouseId }),
    ).toEqual({ from: "2026-12-12", to: "2026-12-12", warehouseId });
  });

  it("rejects missing, malformed or reversed dates", () => {
    expect(WarehouseFlowQuerySchema.safeParse({ to: "2026-12-12" }).success).toBe(false);
    expect(WarehouseFlowQuerySchema.safeParse({ from: "2026-12-01" }).success).toBe(false);
    expect(
      WarehouseFlowQuerySchema.safeParse({ from: "12/01/2026", to: "2026-12-12" }).success,
    ).toBe(false);
    expect(
      WarehouseFlowQuerySchema.safeParse({ from: "2026-12-12", to: "2026-12-01" }).success,
    ).toBe(false);
  });

  it("rejects a malformed warehouse id", () => {
    expect(
      WarehouseFlowQuerySchema.safeParse({
        from: "2026-12-01",
        to: "2026-12-12",
        warehouseId: "nope",
      }).success,
    ).toBe(false);
  });
});
