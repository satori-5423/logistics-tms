import { describe, expect, it } from "vitest";
import {
  formatPercentBp,
  hasSurchargeNote,
  isIsoDate,
  isValidSurchargePeriod,
  surchargeRoute,
  toPercentBp,
} from "./surcharges.ts";

describe("toPercentBp", () => {
  it("converts decimal percentages to basis points", () => {
    expect(toPercentBp("5.5")).toBe(550);
    expect(toPercentBp("0")).toBe(0);
    expect(toPercentBp("")).toBeNull();
    expect(toPercentBp("101")).toBeNull();
    expect(toPercentBp("abc")).toBeNull();
  });
});

describe("formatPercentBp", () => {
  it("formats basis points as a localized percentage", () => {
    expect(formatPercentBp(550, "en")).toBe("5.5%");
    expect(formatPercentBp(null, "en")).toBeNull();
  });
});

describe("surchargeRoute", () => {
  it("shows wildcards for optional route cities", () => {
    expect(surchargeRoute("Shanghai", null)).toBe("Shanghai -> *");
    expect(surchargeRoute(null, null)).toBe("* -> *");
  });
});

describe("isValidSurchargePeriod", () => {
  it("rejects inverted date ranges", () => {
    expect(isValidSurchargePeriod("", "2026-12-31")).toBe(true);
    expect(isValidSurchargePeriod("2026-12-31", "2026-12-01")).toBe(false);
  });
});

describe("hasSurchargeNote", () => {
  it("requires non-whitespace note text", () => {
    expect(hasSurchargeNote("delivery fee")).toBe(true);
    expect(hasSurchargeNote("   ")).toBe(false);
  });
});

describe("isIsoDate", () => {
  it("requires a real YYYY-MM-DD date", () => {
    expect(isIsoDate("2026-12-31")).toBe(true);
    expect(isIsoDate("2026-12")).toBe(false);
    expect(isIsoDate("2026-02-30")).toBe(false);
  });
});
