import { describe, expect, it } from "vitest";
import {
  isValidSettlementRange,
  normalizePaymentReference,
  settlementActions,
} from "./carrier-settlements.ts";

describe("settlementActions", () => {
  it("maps statuses to allowed actions", () => {
    expect(settlementActions("PENDING")).toEqual(["approve", "dispute"]);
    expect(settlementActions("APPROVED")).toEqual(["pay", "dispute"]);
    expect(settlementActions("DISPUTED")).toEqual(["approve"]);
    expect(settlementActions("PAID")).toEqual([]);
  });
});

describe("normalizePaymentReference", () => {
  it("trims and truncates the optional reference", () => {
    expect(normalizePaymentReference("  BANK-1  ")).toBe("BANK-1");
    expect(normalizePaymentReference("   ")).toBeNull();
    expect(normalizePaymentReference("x".repeat(250))).toHaveLength(200);
  });
});

describe("isValidSettlementRange", () => {
  it("rejects inverted dates", () => {
    expect(isValidSettlementRange("", "2026-12-31")).toBe(true);
    expect(isValidSettlementRange("2026-12-31", "2026-12-01")).toBe(false);
  });
});
