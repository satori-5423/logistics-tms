import { describe, expect, it } from "vitest";
import { formatMoney, formatPeriod } from "./format.ts";
import {
  defaultStatementPeriod,
  isDateOnly,
  toCreateStatementInput,
  validateStatementDraft,
  type StatementDraft,
} from "./statement-draft.ts";

function draft(overrides: Partial<StatementDraft> = {}): StatementDraft {
  return {
    customerId: " 5c4f4e2a-0f7c-4f6f-9a6d-2c8f0f4e1a11 ",
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    currency: "cny",
    ...overrides,
  };
}

describe("formatMoney", () => {
  it("formats two-decimal currencies with the currency code", () => {
    expect(formatMoney({ amount: 123456, currency: "CNY" })).toBe("1234.56 CNY");
    expect(formatMoney({ amount: 0, currency: "USD" })).toBe("0.00 USD");
    expect(formatMoney({ amount: -500, currency: "EUR" })).toBe("-5.00 EUR");
  });

  it("uses the currency's fraction digits", () => {
    expect(formatMoney({ amount: 5000, currency: "JPY" })).toBe("5000 JPY");
    expect(formatMoney({ amount: 125000, currency: "KWD" })).toBe("125.000 KWD");
  });

  it("keeps the sign for negative amounts in any precision", () => {
    expect(formatMoney({ amount: -5000, currency: "JPY" })).toBe("-5000 JPY");
    expect(formatMoney({ amount: -125500, currency: "KWD" })).toBe("-125.500 KWD");
  });
});

describe("formatPeriod", () => {
  it("joins inclusive period boundaries", () => {
    expect(formatPeriod("2026-12-01", "2026-12-31")).toBe("2026-12-01 - 2026-12-31");
  });
});

describe("isDateOnly", () => {
  it("accepts real calendar dates and rejects impossible ones", () => {
    expect(isDateOnly("2026-02-28")).toBe(true);
    expect(isDateOnly("2024-02-29")).toBe(true);
    expect(isDateOnly("2026-02-29")).toBe(false);
    expect(isDateOnly("2026-02-30")).toBe(false);
    expect(isDateOnly("12/01/2026")).toBe(false);
  });
});

describe("validateStatementDraft", () => {
  it("accepts a complete draft", () => {
    expect(validateStatementDraft(draft())).toBeNull();
  });

  it("requires a customer and valid dates", () => {
    expect(validateStatementDraft(draft({ customerId: "  " }))).toBe("customerRequired");
    expect(validateStatementDraft(draft({ periodStart: "" }))).toBe("periodStartInvalid");
    expect(validateStatementDraft(draft({ periodEnd: "2026-13-01" }))).toBe("periodEndInvalid");
  });

  it("rejects an inverted period", () => {
    expect(validateStatementDraft(draft({ periodStart: "2026-12-31", periodEnd: "2026-12-01" }))).toBe(
      "periodOrder",
    );
  });

  it("requires a three-letter currency", () => {
    expect(validateStatementDraft(draft({ currency: "CN" }))).toBe("currencyInvalid");
    expect(validateStatementDraft(draft({ currency: "" }))).toBe("currencyInvalid");
  });
});

describe("toCreateStatementInput", () => {
  it("trims the customer and normalizes the currency", () => {
    expect(toCreateStatementInput(draft())).toEqual({
      customerId: "5c4f4e2a-0f7c-4f6f-9a6d-2c8f0f4e1a11",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      currency: "CNY",
    });
  });

  it("returns null for invalid drafts", () => {
    expect(toCreateStatementInput(draft({ periodStart: "2026-12-31", periodEnd: "2026-12-01" }))).toBeNull();
  });
});

describe("defaultStatementPeriod", () => {
  it("uses the first day of the month through today", () => {
    expect(defaultStatementPeriod(new Date("2026-12-09T12:00:00.000Z"))).toEqual({
      periodStart: "2026-12-01",
      periodEnd: "2026-12-09",
    });
  });
});
