import { describe, expect, it } from "vitest";
import {
  SetStockCostInputSchema,
  StockValuationQuerySchema,
} from "./stock-cost.ts";

describe("SetStockCostInputSchema", () => {
  it("accepts integer unit costs and normalizes currency", () => {
    expect(SetStockCostInputSchema.parse({ unitCost: 0, currency: "  usd " })).toEqual({
      unitCost: 0,
      currency: "USD",
    });
    expect(
      SetStockCostInputSchema.parse({ unitCost: 2147483647, currency: "CNY" }),
    ).toEqual({ unitCost: 2147483647, currency: "CNY" });
  });

  it("rejects negative, decimal or oversized costs and bad currencies", () => {
    for (const unitCost of [-1, 1.5, 2147483648, "100", null]) {
      expect(SetStockCostInputSchema.safeParse({ unitCost, currency: "USD" }).success).toBe(false);
    }
    for (const currency of ["", "US", "USDD", "12A", "U1D", "$$$"]) {
      expect(
        SetStockCostInputSchema.safeParse({ unitCost: 100, currency }).success,
      ).toBe(false);
    }
    expect(SetStockCostInputSchema.safeParse({ unitCost: 100 }).success).toBe(false);
  });
});

describe("StockValuationQuerySchema", () => {
  it("accepts optional uuid filters", () => {
    const warehouseId = "33333333-3333-4333-8333-333333333333";
    const itemId = "22222222-2222-4222-8222-222222222222";
    expect(StockValuationQuerySchema.parse({})).toEqual({});
    expect(StockValuationQuerySchema.parse({ warehouseId, itemId })).toEqual({
      warehouseId,
      itemId,
    });
  });

  it("rejects malformed filters", () => {
    expect(StockValuationQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
    expect(StockValuationQuerySchema.safeParse({ itemId: "nope" }).success).toBe(false);
  });
});
