import { describe, expect, it } from "vitest";
import { ABC_DEFAULT_DAYS, ItemAbcQuerySchema } from "./item-abc.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

describe("ItemAbcQuerySchema", () => {
  it("accepts an optional warehouse and day window", () => {
    expect(ItemAbcQuerySchema.parse({})).toEqual({});
    expect(ItemAbcQuerySchema.parse({ warehouseId })).toEqual({ warehouseId });
    expect(ItemAbcQuerySchema.parse({ days: "90" })).toEqual({ days: "90" });
  });

  it("rejects malformed ids and non-positive/non-numeric days", () => {
    expect(ItemAbcQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
    expect(ItemAbcQuerySchema.safeParse({ days: "0" }).success).toBe(false);
    expect(ItemAbcQuerySchema.safeParse({ days: "-1" }).success).toBe(false);
    expect(ItemAbcQuerySchema.safeParse({ days: "abc" }).success).toBe(false);
  });

  it("has a 90 day default", () => {
    expect(ABC_DEFAULT_DAYS).toBe(90);
  });
});
