import { describe, expect, it } from "vitest";
import type { Budget } from "@logistics/api-client";
import {
  budgetDraft,
  defaultBudgetVariancePeriod,
  toBudgetInput,
  validateBudgetDraft,
  validateBudgetVarianceRange,
  type BudgetDraft,
  type BudgetRecord,
} from "./budgets.ts";

const storedBudget: BudgetRecord = {
  id: "budget-1",
  periodFrom: "2026-12-01",
  periodTo: "2026-12-31",
  currency: "CNY",
  amount: 123456,
  note: "December",
  createdAt: "2026-12-01T00:00:00.000Z",
} satisfies Budget;

const draft: BudgetDraft = {
  periodFrom: "2027-01-01",
  periodTo: "2027-01-31",
  currency: "cny",
  amount: "1234.56",
  note: " January ",
};

describe("validateBudgetDraft", () => {
  it("rejects invalid dates, currencies and non-positive amounts", () => {
    expect(validateBudgetDraft({ ...draft, periodFrom: "" }, [])).toBe("periodFromInvalid");
    expect(validateBudgetDraft({ ...draft, periodTo: "2027-02-30" }, [])).toBe("periodToInvalid");
    expect(
      validateBudgetDraft({ ...draft, periodFrom: "2027-02-01", periodTo: "2027-01-01" }, []),
    ).toBe("periodOrder");
    expect(validateBudgetDraft({ ...draft, currency: "CN" }, [])).toBe("currencyInvalid");
    expect(validateBudgetDraft({ ...draft, amount: "0" }, [])).toBe("amountInvalid");
  });

  it("detects an existing period and currency pair but ignores the edited row", () => {
    const conflictDraft: BudgetDraft = {
      ...draft,
      periodFrom: storedBudget.periodFrom,
      periodTo: storedBudget.periodTo,
    };
    expect(validateBudgetDraft(conflictDraft, [storedBudget])).toBe("conflict");
    expect(validateBudgetDraft(conflictDraft, [storedBudget], storedBudget.id)).toBeNull();
    expect(validateBudgetDraft(draft, [])).toBeNull();
  });
});

describe("toBudgetInput", () => {
  it("sends integer minor units and trims the note", () => {
    const input = toBudgetInput(draft);
    expect(input.periodFrom).toBe("2027-01-01");
    expect(input.currency).toBe("CNY");
    expect(input.amount).toBe(123456);
    expect(Number.isInteger(input.amount)).toBe(true);
    expect(input.note).toBe("January");
  });

  it("respects zero-decimal currencies", () => {
    const input = toBudgetInput({ ...draft, currency: "JPY", amount: "1234" });
    expect(input.amount).toBe(1234);
    expect(Number.isInteger(input.amount)).toBe(true);
  });
});

describe("budgetDraft", () => {
  it("renders stored minor units as an editable decimal", () => {
    expect(budgetDraft(storedBudget).amount).toBe("1234.56");
    expect(budgetDraft(storedBudget).currency).toBe("CNY");
    expect(budgetDraft(storedBudget).note).toBe("December");
  });
});

describe("validateBudgetVarianceRange", () => {
  it("allows empty bounds and rejects inverted ranges", () => {
    expect(validateBudgetVarianceRange("", "")).toBeNull();
    expect(validateBudgetVarianceRange("2026-12-01", "")).toBeNull();
    expect(validateBudgetVarianceRange("2026-12-01", "2026-12-31")).toBeNull();
    expect(validateBudgetVarianceRange("", "2026-12-32")).toBe("toInvalid");
    expect(validateBudgetVarianceRange("2026-12-31", "2026-12-01")).toBe("rangeInvalid");
  });
});

describe("defaultBudgetVariancePeriod", () => {
  it("uses the first day of the month through today", () => {
    expect(defaultBudgetVariancePeriod(new Date("2026-12-09T12:00:00.000Z"))).toEqual({
      from: "2026-12-01",
      to: "2026-12-09",
    });
  });
});
