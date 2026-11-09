import { describe, expect, it } from "vitest";
import {
  CreateReplenishmentRuleInputSchema,
  ListReplenishmentRulesQuerySchema,
  ReplenishmentSuggestionsQuerySchema,
  toReplenishmentRuleFilter,
  UpdateReplenishmentRuleInputSchema,
} from "./replenishment.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";
const itemId = "33333333-3333-4333-8333-333333333333";

describe("CreateReplenishmentRuleInputSchema", () => {
  it("accepts a valid range including a zero minimum", () => {
    expect(
      CreateReplenishmentRuleInputSchema.parse({ warehouseId, itemId, minQty: 0, maxQty: 10 }),
    ).toEqual({ warehouseId, itemId, minQty: 0, maxQty: 10 });
  });

  it("rejects max <= min, negative quantities and malformed ids", () => {
    for (const [minQty, maxQty] of [
      [5, 5],
      [6, 5],
    ]) {
      expect(
        CreateReplenishmentRuleInputSchema.safeParse({ warehouseId, itemId, minQty, maxQty }).success,
      ).toBe(false);
    }
    expect(
      CreateReplenishmentRuleInputSchema.safeParse({ warehouseId, itemId, minQty: -1, maxQty: 10 }).success,
    ).toBe(false);
    expect(
      CreateReplenishmentRuleInputSchema.safeParse({ warehouseId: "nope", itemId, minQty: 1, maxQty: 2 }).success,
    ).toBe(false);
  });

  it("rejects missing fields and non-integer quantities", () => {
    expect(CreateReplenishmentRuleInputSchema.safeParse({}).success).toBe(false);
    expect(
      CreateReplenishmentRuleInputSchema.safeParse({ warehouseId, itemId, minQty: 1.5, maxQty: 3 }).success,
    ).toBe(false);
  });
});

describe("UpdateReplenishmentRuleInputSchema", () => {
  it("accepts partial updates, including active = false", () => {
    expect(UpdateReplenishmentRuleInputSchema.parse({ minQty: 2 })).toEqual({ minQty: 2 });
    expect(UpdateReplenishmentRuleInputSchema.parse({ active: false })).toEqual({ active: false });
    expect(UpdateReplenishmentRuleInputSchema.parse({ minQty: 2, maxQty: 4, active: true })).toEqual({
      minQty: 2,
      maxQty: 4,
      active: true,
    });
  });

  it("rejects an empty update and invalid quantities", () => {
    expect(UpdateReplenishmentRuleInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateReplenishmentRuleInputSchema.safeParse({ minQty: -1 }).success).toBe(false);
    expect(UpdateReplenishmentRuleInputSchema.safeParse({ maxQty: 1.5 }).success).toBe(false);
  });
});

describe("ListReplenishmentRulesQuerySchema", () => {
  it("accepts an empty filter and keeps active flags as strings", () => {
    expect(ListReplenishmentRulesQuerySchema.parse({})).toEqual({});
    expect(ListReplenishmentRulesQuerySchema.parse({ active: "true" }).active).toBe("true");
    expect(ListReplenishmentRulesQuerySchema.parse({ active: "false" }).active).toBe("false");
    expect(ListReplenishmentRulesQuerySchema.parse({ warehouseId }).warehouseId).toBe(warehouseId);
  });

  it("rejects an invalid active flag and warehouse id", () => {
    expect(ListReplenishmentRulesQuerySchema.safeParse({ active: "yes" }).success).toBe(false);
    expect(ListReplenishmentRulesQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("toReplenishmentRuleFilter", () => {
  it("converts the query string into an optional boolean filter", () => {
    expect(toReplenishmentRuleFilter({})).toEqual({});
    expect(toReplenishmentRuleFilter({ warehouseId, active: "true" })).toEqual({
      warehouseId,
      active: true,
    });
    expect(toReplenishmentRuleFilter({ active: "false" })).toEqual({ active: false });
  });
});

describe("ReplenishmentSuggestionsQuerySchema", () => {
  it("requires a warehouse id", () => {
    expect(ReplenishmentSuggestionsQuerySchema.parse({ warehouseId })).toEqual({ warehouseId });
    expect(ReplenishmentSuggestionsQuerySchema.safeParse({}).success).toBe(false);
    expect(ReplenishmentSuggestionsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});
