import { describe, expect, it } from "vitest";
import {
  defaultReportPeriod,
  formatHours,
  formatPercent,
  isUnroutedRouteLabel,
  validateReportRange,
} from "./report.ts";

describe("validateReportRange", () => {
  it("accepts a valid calendar range", () => {
    expect(validateReportRange("2026-12-01", "2026-12-12")).toBeNull();
  });

  it("rejects invalid dates and reversed ranges", () => {
    expect(validateReportRange("2026-02-30", "2026-03-01")).toBe("fromInvalid");
    expect(validateReportRange("2026-12-01", "bad")).toBe("toInvalid");
    expect(validateReportRange("2026-12-12", "2026-12-01")).toBe("rangeInvalid");
  });
});

describe("defaultReportPeriod", () => {
  it("uses the Shanghai calendar month", () => {
    expect(defaultReportPeriod(new Date("2026-12-11T20:00:00.000Z"))).toEqual({
      from: "2026-12-01",
      to: "2026-12-12",
    });
  });
});

describe("formatters", () => {
  it("renders percentages and hours with a dash for null", () => {
    expect(formatPercent(0.923, "en")).toBe("92.3%");
    expect(formatPercent(null, "en")).toBe("-");
    expect(formatHours(4.567, "en")).toBe("4.6");
    expect(formatHours(null, "en")).toBe("-");
  });
});

describe("isUnroutedRouteLabel", () => {
  it("detects the placeholder route label with optional padding", () => {
    expect(isUnroutedRouteLabel("? -> ?")).toBe(true);
    expect(isUnroutedRouteLabel("  ? -> ? ")).toBe(true);
  });

  it("keeps real routes", () => {
    expect(isUnroutedRouteLabel("Shanghai -> Tokyo")).toBe(false);
    expect(isUnroutedRouteLabel("? -> Tokyo")).toBe(false);
  });
});
