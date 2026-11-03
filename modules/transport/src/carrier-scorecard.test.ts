import { describe, expect, expectTypeOf, it } from "vitest";
import type { CarrierScorecardQuery } from "./carrier-scorecard.ts";
import { CarrierScorecardQuerySchema, averageTransitHours } from "./carrier-scorecard.ts";

describe("averageTransitHours", () => {
  it("returns null when there is nothing to measure", () => {
    expect(averageTransitHours([])).toEqual({ averageTransitHours: null, measuredDeliveries: 0 });
  });

  it("skips waybills without a delivery timestamp", () => {
    const result = averageTransitHours([
      { createdAt: "2026-01-10T00:00:00.000Z", deliveredAt: null },
      { createdAt: "2026-01-10T00:00:00.000Z", deliveredAt: "2026-01-11T00:00:00.000Z" },
    ]);
    expect(result).toEqual({ averageTransitHours: 24, measuredDeliveries: 1 });
  });

  it("averages delivered waybills", () => {
    const result = averageTransitHours([
      { createdAt: "2026-01-10T00:00:00.000Z", deliveredAt: "2026-01-11T12:00:00.000Z" },
      { createdAt: "2026-01-10T06:00:00.000Z", deliveredAt: "2026-01-11T06:00:00.000Z" },
    ]);
    expect(result).toEqual({ averageTransitHours: 30, measuredDeliveries: 2 });
  });

  it("rounds the average to two decimals", () => {
    const result = averageTransitHours([
      { createdAt: "2026-01-10T00:00:00.000Z", deliveredAt: "2026-01-10T01:00:00.000Z" },
      { createdAt: "2026-01-10T00:00:00.000Z", deliveredAt: "2026-01-10T01:20:00.000Z" },
    ]);
    expect(result.averageTransitHours).toBe(1.17);
    expect(result.measuredDeliveries).toBe(2);
  });

  it("ignores clock skew that would produce a negative transit time", () => {
    const result = averageTransitHours([
      { createdAt: "2026-01-10T12:00:00.000Z", deliveredAt: "2026-01-10T00:00:00.000Z" },
      { createdAt: "2026-01-10T00:00:00.000Z", deliveredAt: "2026-01-10T06:00:00.000Z" },
    ]);
    expect(result).toEqual({ averageTransitHours: 6, measuredDeliveries: 1 });
  });

  it("ignores unparseable timestamps", () => {
    const result = averageTransitHours([
      { createdAt: "not-a-date", deliveredAt: "2026-01-10T06:00:00.000Z" },
      { createdAt: "2026-01-10T00:00:00.000Z", deliveredAt: "bogus" },
    ]);
    expect(result).toEqual({ averageTransitHours: null, measuredDeliveries: 0 });
  });
});

describe("CarrierScorecardQuerySchema", () => {
  it("treats empty query values as absent", () => {
    expect(CarrierScorecardQuerySchema.parse({ from: "", to: "" })).toEqual({ from: undefined, to: undefined });
  });

  it("accepts a valid range", () => {
    expect(CarrierScorecardQuerySchema.parse({ from: "2026-01-01", to: "2026-01-31" })).toEqual({
      from: "2026-01-01",
      to: "2026-01-31",
    });
  });

  it("rejects a reversed range", () => {
    const result = CarrierScorecardQuerySchema.safeParse({ from: "2026-02-01", to: "2026-01-01" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["from"]);
  });

  it("rejects a malformed date", () => {
    expect(CarrierScorecardQuerySchema.safeParse({ from: "01/02/2026" }).success).toBe(false);
  });

  it("infers string | undefined for the date parameters", () => {
    // Guards #395: a schema whose inferred output degrades to `{}` (for example
    // through `z.preprocess` with older zod typings) breaks the route's
    // `from: string | null` mapping.
    expectTypeOf<NonNullable<CarrierScorecardQuery["from"]>>().toEqualTypeOf<string>();
    expectTypeOf<NonNullable<CarrierScorecardQuery["to"]>>().toEqualTypeOf<string>();
  });
});
