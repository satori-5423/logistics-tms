import { describe, expect, it } from "vitest";
import {
  amountToMinor,
  currencyFractionDigits,
  expenseInput,
  expenseProblem,
  initialExpenseForm,
  todayDate,
} from "./expense-form.ts";

describe("currencyFractionDigits", () => {
  it("follows Intl currency decimals", () => {
    expect(currencyFractionDigits("CNY")).toBe(2);
    expect(currencyFractionDigits("USD")).toBe(2);
    expect(currencyFractionDigits("EUR")).toBe(2);
    expect(currencyFractionDigits("JPY")).toBe(0);
  });
});

describe("amountToMinor", () => {
  it("converts major units to integer minor units", () => {
    expect(amountToMinor("12.34", "CNY")).toBe(1234);
    expect(amountToMinor(" 1500 ", "JPY")).toBe(1500);
    expect(amountToMinor("0.5", "USD")).toBe(50);
    expect(amountToMinor("10", "EUR")).toBe(1000);
  });

  it("rejects malformed, negative and over-precision input", () => {
    expect(amountToMinor("", "CNY")).toBeNull();
    expect(amountToMinor("abc", "CNY")).toBeNull();
    expect(amountToMinor("-5", "CNY")).toBeNull();
    expect(amountToMinor("12.345", "CNY")).toBeNull();
    expect(amountToMinor("1500.5", "JPY")).toBeNull();
  });
});

describe("expenseProblem", () => {
  const base = initialExpenseForm(new Date(2026, 11, 16));

  it("requires a positive amount", () => {
    expect(expenseProblem(base)).toBe("amountRequired");
    expect(expenseProblem({ ...base, amount: "0" })).toBe("amountInvalid");
    expect(expenseProblem({ ...base, amount: "12.345" })).toBe("amountInvalid");
    expect(expenseProblem({ ...base, amount: "12.34" })).toBeNull();
  });

  it("rejects amounts above the backend integer range", () => {
    expect(expenseProblem({ ...base, amount: "30000000.00" })).toBe("amountTooLarge");
  });

  it("requires a date and limits the note", () => {
    expect(expenseProblem({ ...base, amount: "12", incurredOn: "" })).toBe("dateRequired");
    expect(expenseProblem({ ...base, amount: "12", note: "a".repeat(501) })).toBe("noteTooLong");
  });
});

describe("expenseInput and todayDate", () => {
  it("builds the API payload with minor units", () => {
    const form = {
      ...initialExpenseForm(new Date(2026, 11, 16)),
      category: "PARKING" as const,
      amount: "3.50",
      currency: "CNY" as const,
      note: "  garage  ",
    };
    expect(expenseInput(form)).toEqual({
      category: "PARKING",
      amount: 350,
      currency: "CNY",
      incurredOn: "2026-12-16",
      note: "garage",
    });
  });

  it("formats today as a local calendar date", () => {
    expect(todayDate(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});
