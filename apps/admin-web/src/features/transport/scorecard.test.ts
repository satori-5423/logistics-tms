import { describe, expect, it } from "vitest";
import { contractState, formatTransitHours } from "./scorecard.ts";

describe("formatTransitHours", () => {
  it("formats hours with one decimal and keeps null empty", () => {
    expect(formatTransitHours(12.34, "en")).toBe("12.3");
    expect(formatTransitHours(0, "en")).toBe("0");
    expect(formatTransitHours(null, "en")).toBeNull();
  });
});

describe("contractState", () => {
  it("distinguishes missing, active and expired contracts", () => {
    expect(contractState({ contractNo: null, contractActive: false })).toBe("none");
    expect(contractState({ contractNo: "CT-1", contractActive: true })).toBe("active");
    expect(contractState({ contractNo: "CT-1", contractActive: false })).toBe("inactive");
  });
});
