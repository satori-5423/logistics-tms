import { describe, expect, it } from "vitest";
import { computeTax, selectTaxRate, type TaxRateLike } from "./tax.ts";

function rate(overrides: Partial<TaxRateLike> & Pick<TaxRateLike, "id">): TaxRateLike {
  return {
    country: null,
    region: null,
    rateBp: 1000,
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    active: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("computeTax", () => {
  it("adds tax to an exclusive amount", () => {
    expect(computeTax(10000, 1300, false)).toEqual({
      taxAmount: 1300,
      netAmount: 10000,
      grossAmount: 11300,
    });
  });

  it("extracts tax from an inclusive amount", () => {
    expect(computeTax(11300, 1300, true)).toEqual({
      taxAmount: 1300,
      netAmount: 10000,
      grossAmount: 11300,
    });
  });

  it("rounds half up to a whole minor unit", () => {
    expect(computeTax(55, 1000, false).taxAmount).toBe(6);
    expect(computeTax(54, 1000, false).taxAmount).toBe(5);

    const inclusive = computeTax(1055, 1000, true);
    expect(inclusive.netAmount).toBe(959);
    expect(inclusive.taxAmount).toBe(96);
    expect(inclusive.netAmount + inclusive.taxAmount).toBe(inclusive.grossAmount);
  });

  it("keeps zero rates and zero amounts at zero", () => {
    expect(computeTax(1234, 0, false)).toEqual({
      taxAmount: 0,
      netAmount: 1234,
      grossAmount: 1234,
    });
    expect(computeTax(1234, 0, true)).toEqual({
      taxAmount: 0,
      netAmount: 1234,
      grossAmount: 1234,
    });
    expect(computeTax(0, 1300, false)).toEqual({
      taxAmount: 0,
      netAmount: 0,
      grossAmount: 0,
    });
  });

  it("rejects invalid amounts and rates", () => {
    expect(() => computeTax(-1, 1000, false)).toThrow(RangeError);
    expect(() => computeTax(1.5, 1000, false)).toThrow(RangeError);
    expect(() => computeTax(100, -1, false)).toThrow(RangeError);
    expect(() => computeTax(100, 10001, false)).toThrow(RangeError);
    expect(() => computeTax(100, 10.5, false)).toThrow(RangeError);
  });
});

describe("selectTaxRate", () => {
  const global = rate({ id: "global" });
  const country = rate({ id: "country", country: "CN" });
  const regional = rate({
    id: "regional",
    country: "CN",
    region: "CA",
    effectiveTo: "2026-12-31",
  });
  const other = rate({ id: "other", country: "US" });
  const expired = rate({
    id: "expired",
    country: "CN",
    region: "CA",
    effectiveFrom: "2025-01-01",
    effectiveTo: "2026-03-01",
  });
  const future = rate({ id: "future", country: "CN", region: "CA", effectiveFrom: "2027-01-01" });
  const inactive = rate({ id: "inactive", country: "CN", region: "CA", active: false });
  const rates = [global, country, regional, other, expired, future, inactive];

  it("prefers the most specific country and region", () => {
    expect(
      selectTaxRate(rates, { country: "CN", region: "CA", asOf: "2026-06-01" })?.id,
    ).toBe("regional");
  });

  it("falls back from region to country to global", () => {
    expect(selectTaxRate(rates, { country: "CN", asOf: "2026-06-01" })?.id).toBe("country");
    expect(selectTaxRate(rates, { country: "JP", asOf: "2026-06-01" })?.id).toBe("global");
    expect(selectTaxRate(rates, { asOf: "2026-06-01" })?.id).toBe("global");
  });

  it("matches a country with no region requested", () => {
    expect(
      selectTaxRate(rates, { country: "US", region: "CA", asOf: "2026-06-01" })?.id,
    ).toBe("other");
  });

  it("honours the effective window", () => {
    expect(
      selectTaxRate(rates, { country: "CN", region: "CA", asOf: "2026-02-01" })?.id,
    ).toBe("regional");
    expect(
      selectTaxRate(rates, { country: "CN", region: "CA", asOf: "2026-03-02" })?.id,
    ).toBe("regional");
    expect(
      selectTaxRate(rates, { country: "CN", region: "CA", asOf: "2027-02-01" })?.id,
    ).toBe("future");
  });

  it("uses an explicit tax rate id and ignores selectors", () => {
    expect(
      selectTaxRate(rates, { taxRateId: "other", country: "CN", region: "CA", asOf: "2026-06-01" })
        ?.id,
    ).toBe("other");
    expect(selectTaxRate(rates, { taxRateId: "missing", asOf: "2026-06-01" })).toBeNull();
    expect(selectTaxRate(rates, { taxRateId: "expired", asOf: "2026-06-01" })).toBeNull();
    expect(selectTaxRate(rates, { taxRateId: "inactive", asOf: "2026-06-01" })).toBeNull();
  });

  it("breaks ties by the newer effective date", () => {
    const newer = rate({
      id: "newer",
      effectiveFrom: "2026-05-01",
      createdAt: "2026-05-01T00:00:00.000Z",
    });
    expect(selectTaxRate([global, newer], { asOf: "2026-06-01" })?.id).toBe("newer");
  });
});
