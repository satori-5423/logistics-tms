import type { CreateStatementInput } from "@logistics/contracts";

export const STATEMENT_CURRENCIES = ["CNY", "USD", "EUR", "JPY"] as const;

export interface StatementDraft {
  customerId: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
}

export type StatementDraftError =
  | "customerRequired"
  | "periodStartInvalid"
  | "periodEndInvalid"
  | "periodOrder"
  | "currencyInvalid";

/** Calendar date (YYYY-MM-DD) that actually exists, without timezone shifts. */
export function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day
  );
}

export function validateStatementDraft(draft: StatementDraft): StatementDraftError | null {
  if (!draft.customerId.trim()) return "customerRequired";
  if (!isDateOnly(draft.periodStart)) return "periodStartInvalid";
  if (!isDateOnly(draft.periodEnd)) return "periodEndInvalid";
  if (draft.periodStart > draft.periodEnd) return "periodOrder";
  if (!/^[A-Za-z]{3}$/.test(draft.currency.trim())) return "currencyInvalid";
  return null;
}

/** Returns the API payload, or null when the draft is invalid. */
export function toCreateStatementInput(draft: StatementDraft): CreateStatementInput | null {
  if (validateStatementDraft(draft) !== null) return null;
  return {
    customerId: draft.customerId.trim(),
    periodStart: draft.periodStart,
    periodEnd: draft.periodEnd,
    currency: draft.currency.trim().toUpperCase(),
  };
}

/** Default billing period: the first day of the current month through today. */
export function defaultStatementPeriod(now: Date = new Date()): {
  periodStart: string;
  periodEnd: string;
} {
  const periodEnd = now.toISOString().slice(0, 10);
  return { periodStart: `${periodEnd.slice(0, 7)}-01`, periodEnd };
}
