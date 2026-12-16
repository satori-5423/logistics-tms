import type { CreateStatementInput } from "@logistics/contracts";
import { isDateOnly } from "@logistics/ui-kit";

export { isDateOnly };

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
