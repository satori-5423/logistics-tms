import { describe, expect, it } from "vitest";
import {
  CreateStockHoldInputSchema,
  ListStockHoldsQuerySchema,
  StockHoldStatusSchema,
} from "./stock-holds.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

describe("CreateStockHoldInputSchema", () => {
  it("accepts a positive quantity and trims the reason", () => {
    expect(CreateStockHoldInputSchema.parse({ quantity: 4, reason: "  QA inspection  " })).toEqual({
      quantity: 4,
      reason: "QA inspection",
    });
  });

  it("rejects non-positive or non-integer quantities", () => {
    for (const quantity of [0, -1, 1.5]) {
      expect(CreateStockHoldInputSchema.safeParse({ quantity, reason: "QA" }).success).toBe(false);
    }
  });

  it("rejects an empty or too long reason", () => {
    expect(CreateStockHoldInputSchema.safeParse({ quantity: 1, reason: "   " }).success).toBe(false);
    expect(
      CreateStockHoldInputSchema.safeParse({ quantity: 1, reason: "x".repeat(201) }).success,
    ).toBe(false);
  });
});

describe("ListStockHoldsQuerySchema", () => {
  it("accepts an empty filter, a warehouse and a status", () => {
    expect(ListStockHoldsQuerySchema.parse({})).toEqual({});
    expect(ListStockHoldsQuerySchema.parse({ warehouseId })).toEqual({ warehouseId });
    expect(ListStockHoldsQuerySchema.parse({ status: "ACTIVE" }).status).toBe("ACTIVE");
    expect(ListStockHoldsQuerySchema.parse({ status: "RELEASED" }).status).toBe("RELEASED");
  });

  it("rejects an unknown status and malformed warehouse id", () => {
    expect(ListStockHoldsQuerySchema.safeParse({ status: "FROZEN" }).success).toBe(false);
    expect(ListStockHoldsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("StockHoldStatusSchema", () => {
  it("only allows active and released", () => {
    expect(StockHoldStatusSchema.safeParse("ACTIVE").success).toBe(true);
    expect(StockHoldStatusSchema.safeParse("RELEASED").success).toBe(true);
    expect(StockHoldStatusSchema.safeParse("CANCELLED").success).toBe(false);
  });
});
