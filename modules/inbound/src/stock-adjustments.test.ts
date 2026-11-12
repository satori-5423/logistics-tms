import { describe, expect, it } from "vitest";
import {
  CreateStockAdjustmentInputSchema,
  ListStockAdjustmentsQuerySchema,
  StockAdjustmentStatusSchema,
} from "./stock-adjustments.ts";

const stockId = "22222222-2222-4222-8222-222222222222";
const warehouseId = "33333333-3333-4333-8333-333333333333";

describe("CreateStockAdjustmentInputSchema", () => {
  it("accepts positive and negative deltas and trims the reason", () => {
    expect(CreateStockAdjustmentInputSchema.parse({ stockId, delta: 5, reason: " count " })).toEqual({
      stockId,
      delta: 5,
      reason: "count",
    });
    expect(
      CreateStockAdjustmentInputSchema.parse({ stockId, delta: -3, reason: "damage" }).delta,
    ).toBe(-3);
  });

  it("rejects a zero or non-integer delta", () => {
    for (const delta of [0, 1.5, "5"]) {
      expect(
        CreateStockAdjustmentInputSchema.safeParse({ stockId, delta, reason: "count" }).success,
      ).toBe(false);
    }
  });

  it("rejects an empty reason and malformed stock id", () => {
    expect(
      CreateStockAdjustmentInputSchema.safeParse({ stockId, delta: 1, reason: "  " }).success,
    ).toBe(false);
    expect(
      CreateStockAdjustmentInputSchema.safeParse({ stockId: "nope", delta: 1, reason: "count" })
        .success,
    ).toBe(false);
    expect(CreateStockAdjustmentInputSchema.safeParse({}).success).toBe(false);
  });
});

describe("ListStockAdjustmentsQuerySchema", () => {
  it("accepts an empty filter, a status and a warehouse", () => {
    expect(ListStockAdjustmentsQuerySchema.parse({})).toEqual({});
    expect(ListStockAdjustmentsQuerySchema.parse({ status: "PENDING" }).status).toBe("PENDING");
    expect(ListStockAdjustmentsQuerySchema.parse({ warehouseId }).warehouseId).toBe(warehouseId);
  });

  it("rejects an unknown status and malformed warehouse id", () => {
    expect(ListStockAdjustmentsQuerySchema.safeParse({ status: "DONE" }).success).toBe(false);
    expect(ListStockAdjustmentsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("StockAdjustmentStatusSchema", () => {
  it("only allows pending, approved and rejected", () => {
    for (const status of ["PENDING", "APPROVED", "REJECTED"]) {
      expect(StockAdjustmentStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(StockAdjustmentStatusSchema.safeParse("CANCELLED").success).toBe(false);
  });
});
