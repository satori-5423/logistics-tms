import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import {
  defaultReportingPeriod,
  formatHours,
  formatPercent,
  formatRevenue,
  isDateOnly,
  isForbidden,
  isUnroutedRouteLabel,
  validateReportingRange,
} from "./report.ts";

describe("defaultReportingPeriod", () => {
  it("uses the Asia/Shanghai calendar month through today", () => {
    expect(defaultReportingPeriod(new Date("2026-12-09T12:00:00.000Z"))).toEqual({
      from: "2026-12-01",
      to: "2026-12-09",
    });
  });

  it("rolls over at Shanghai midnight, not UTC midnight", () => {
    expect(defaultReportingPeriod(new Date("2026-12-31T16:30:00.000Z"))).toEqual({
      from: "2027-01-01",
      to: "2027-01-01",
    });
  });
});

describe("isDateOnly", () => {
  it("accepts real dates and rejects impossible ones", () => {
    expect(isDateOnly("2026-02-28")).toBe(true);
    expect(isDateOnly("2024-02-29")).toBe(true);
    expect(isDateOnly("2026-02-29")).toBe(false);
    expect(isDateOnly("2026-13-01")).toBe(false);
    expect(isDateOnly("12/01/2026")).toBe(false);
  });
});

describe("validateReportingRange", () => {
  it("accepts a valid closed range", () => {
    expect(validateReportingRange("2026-12-01", "2026-12-31")).toBeNull();
  });

  it("reports invalid dates and inverted ranges", () => {
    expect(validateReportingRange("", "2026-12-31")).toBe("fromInvalid");
    expect(validateReportingRange("2026-12-01", "2026-02-30")).toBe("toInvalid");
    expect(validateReportingRange("2026-12-31", "2026-12-01")).toBe("rangeInvalid");
  });
});

describe("formatRevenue", () => {
  it("formats minor units with currency-specific fraction digits", () => {
    expect(formatRevenue(125000, "CNY", "en")).toContain("1,250.00");
    expect(formatRevenue(0, "USD", "en")).toBe("$0.00");
    expect(formatRevenue(125000, "KWD", "en")).toContain("125.000");
  });

  it("handles currencies without minor units", () => {
    const formatted = formatRevenue(125000, "JPY", "en");
    expect(formatted).toContain("125,000");
    expect(formatted).not.toContain(".");
  });
});

describe("isForbidden", () => {
  it("recognizes API permission failures", () => {
    expect(
      isForbidden(new ApiError(403, { error: { code: "FORBIDDEN", message: "denied" } })),
    ).toBe(true);
    expect(
      isForbidden(new ApiError(500, { error: { code: "INTERNAL", message: "boom" } })),
    ).toBe(false);
    expect(isForbidden(new Error("denied"))).toBe(false);
  });
});

describe("isUnroutedRouteLabel", () => {
  it("matches only the missing-city route label", () => {
    expect(isUnroutedRouteLabel("? -> ?")).toBe(true);
    expect(isUnroutedRouteLabel("  ? -> ? ")).toBe(true);
    expect(isUnroutedRouteLabel("Shanghai -> Tokyo")).toBe(false);
    expect(isUnroutedRouteLabel("? -> Tokyo")).toBe(false);
  });
});

describe("formatHours", () => {
  it("formats nullable hours with one decimal", () => {
    expect(formatHours(12.34, "en")).toBe("12.3");
    expect(formatHours(null, "en")).toBeNull();
  });
});

describe("formatPercent", () => {
  it("formats rates as localized percentages and keeps null empty", () => {
    expect(formatPercent(0.934, "en")).toBe("93.4%");
    expect(formatPercent(null, "en")).toBeNull();
  });
});
