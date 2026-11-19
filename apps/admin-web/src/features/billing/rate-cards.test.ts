import { describe, expect, it } from "vitest";
import {
  rateCardActions,
  rateCardPeriod,
  toMinorUnits,
  validateRateCardDraft,
} from "./rate-cards.ts";

describe("rateCardActions", () => {
  it("maps each status to the next workflow action", () => {
    expect(rateCardActions("DRAFT")).toEqual(["submit"]);
    expect(rateCardActions("PENDING_APPROVAL")).toEqual(["approve"]);
    expect(rateCardActions("APPROVED")).toEqual(["activate"]);
    expect(rateCardActions("ACTIVE")).toEqual(["newVersion"]);
    expect(rateCardActions("ARCHIVED")).toEqual([]);
  });
});

describe("validateRateCardDraft", () => {
  it("requires a name and a valid date range", () => {
    const base = { name: "Card", customerId: "", effectiveFrom: "", effectiveTo: "" };
    expect(validateRateCardDraft(base)).toBeNull();
    expect(validateRateCardDraft({ ...base, name: " " })).toBe("nameRequired");
    expect(
      validateRateCardDraft({ ...base, effectiveFrom: "2026-12-31", effectiveTo: "2026-12-01" }),
    ).toBe("rangeInvalid");
  });
});

describe("toMinorUnits", () => {
  it("uses currency-specific fraction digits", () => {
    expect(toMinorUnits("12.34", "CNY")).toBe(1234);
    expect(toMinorUnits("1234", "JPY")).toBe(1234);
    expect(toMinorUnits("1.234", "KWD")).toBe(1234);
    expect(toMinorUnits("abc", "CNY")).toBeNull();
  });
});

describe("rateCardPeriod", () => {
  it("formats optional effective dates", () => {
    expect(rateCardPeriod({ effectiveFrom: null, effectiveTo: null } as never)).toBe("-");
    expect(
      rateCardPeriod({ effectiveFrom: "2026-01-01", effectiveTo: null } as never),
    ).toBe("2026-01-01 - -");
  });
});
