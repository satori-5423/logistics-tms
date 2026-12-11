import { describe, expect, it } from "vitest";
import { AGING_BUCKETS, bucketForAgeDays, StockAgingQuerySchema } from "./stock-aging.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

describe("bucketForAgeDays", () => {
  it("maps the bucket boundaries", () => {
    for (const ageDays of [-1, 0, 1, 30]) {
      expect(bucketForAgeDays(ageDays)).toBe("0-30");
    }
    for (const ageDays of [31, 45, 60]) {
      expect(bucketForAgeDays(ageDays)).toBe("31-60");
    }
    for (const ageDays of [61, 75, 90]) {
      expect(bucketForAgeDays(ageDays)).toBe("61-90");
    }
    for (const ageDays of [91, 365, 5000]) {
      expect(bucketForAgeDays(ageDays)).toBe("90+");
    }
  });

  it("keeps the declared bucket order", () => {
    expect(AGING_BUCKETS).toEqual(["0-30", "31-60", "61-90", "90+"]);
  });
});

describe("StockAgingQuerySchema", () => {
  it("accepts an empty query, a warehouse and an asOf timestamp", () => {
    expect(StockAgingQuerySchema.parse({})).toEqual({});
    expect(StockAgingQuerySchema.parse({ warehouseId })).toEqual({ warehouseId });
    expect(StockAgingQuerySchema.parse({ asOf: "2026-12-11T04:00:00.000Z" }).asOf).toBe(
      "2026-12-11T04:00:00.000Z",
    );
    expect(StockAgingQuerySchema.parse({ asOf: "2026-12-11T12:00:00+08:00" }).asOf).toBe(
      "2026-12-11T12:00:00+08:00",
    );
  });

  it("rejects malformed timestamps and warehouse ids", () => {
    expect(StockAgingQuerySchema.safeParse({ asOf: "11/12/2026" }).success).toBe(false);
    expect(StockAgingQuerySchema.safeParse({ asOf: "2026-12-11" }).success).toBe(false);
    expect(StockAgingQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});
