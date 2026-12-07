import type { DriverExpenseCategory } from "@logistics/api-client";

export const EXPENSE_CATEGORIES: readonly DriverExpenseCategory[] = [
  "TOLL",
  "FUEL",
  "PARKING",
  "OTHER",
];

export const EXPENSE_CURRENCIES = ["CNY", "USD", "EUR", "JPY"] as const;
export type ExpenseCurrency = (typeof EXPENSE_CURRENCIES)[number];

export const MAX_EXPENSE_MINOR = 2_147_483_647;
export const MAX_EXPENSE_NOTE = 500;

export interface ExpenseForm {
  category: DriverExpenseCategory;
  amount: string;
  currency: ExpenseCurrency;
  incurredOn: string;
  note: string;
}

export type ExpenseProblem =
  | "amountRequired"
  | "amountInvalid"
  | "amountTooLarge"
  | "dateRequired"
  | "noteTooLong"
  | null;

/** Currency fraction digits from Intl, e.g. CNY/USD/EUR = 2, JPY = 0. */
export function currencyFractionDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function todayDate(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function initialExpenseForm(now: Date = new Date()): ExpenseForm {
  return {
    category: "TOLL",
    amount: "",
    currency: "CNY",
    incurredOn: todayDate(now),
    note: "",
  };
}

/**
 * Parses a major-unit amount string into minor units using the currency's
 * Intl fraction digits. Returns null for malformed or over-precision input.
 */
export function amountToMinor(input: string, currency: string): number | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const digits = currencyFractionDigits(currency);
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > digits) return null;
  const scale = 10 ** digits;
  const minor = Number(whole) * scale + Number((fraction + "0".repeat(digits)).slice(0, digits) || "0");
  return Number.isSafeInteger(minor) ? minor : null;
}

export function expenseProblem(form: ExpenseForm): ExpenseProblem {
  if (!form.amount.trim()) return "amountRequired";
  const minor = amountToMinor(form.amount, form.currency);
  if (minor === null || minor <= 0) return "amountInvalid";
  if (minor > MAX_EXPENSE_MINOR) return "amountTooLarge";
  if (!form.incurredOn) return "dateRequired";
  if (form.note.trim().length > MAX_EXPENSE_NOTE) return "noteTooLong";
  return null;
}

export function expenseInput(form: ExpenseForm) {
  const minor = amountToMinor(form.amount, form.currency);
  return {
    category: form.category,
    amount: minor ?? 0,
    currency: form.currency,
    incurredOn: form.incurredOn,
    note: form.note.trim() || undefined,
  };
}
