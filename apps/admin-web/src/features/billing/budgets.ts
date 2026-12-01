import { ApiError } from "@logistics/api-client";
import type {
  Budget,
  BudgetVarianceReport,
  BudgetVarianceRow,
  CreateBudgetInput,
} from "@logistics/api-client";
import { currencyMinorDigits, toMinorUnits } from "./rate-cards.ts";
import { defaultStatementPeriod, isDateOnly } from "./statement-draft.ts";

/** The API exposes budget amounts as integer minor units. */
export type BudgetRecord = Budget;

export type BudgetVarianceRecordRow = BudgetVarianceRow;

export type BudgetVarianceRecord = BudgetVarianceReport;

export interface BudgetDraft {
  periodFrom: string;
  periodTo: string;
  currency: string;
  amount: string;
  note: string;
}

export type BudgetDraftError =
  | "periodFromInvalid"
  | "periodToInvalid"
  | "periodOrder"
  | "currencyInvalid"
  | "amountInvalid"
  | "conflict";

/** Validates a budget draft, including the unique period + currency rule. */
export function validateBudgetDraft(
  draft: BudgetDraft,
  existing: readonly BudgetRecord[],
  editingId?: string,
): BudgetDraftError | null {
  if (!isDateOnly(draft.periodFrom)) return "periodFromInvalid";
  if (!isDateOnly(draft.periodTo)) return "periodToInvalid";
  if (draft.periodFrom > draft.periodTo) return "periodOrder";
  const currency = draft.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return "currencyInvalid";
  const minor = toMinorUnits(draft.amount, currency);
  if (minor === null || minor <= 0) return "amountInvalid";
  const conflict = existing.some(
    (budget) =>
      budget.id !== editingId &&
      budget.periodFrom === draft.periodFrom &&
      budget.periodTo === draft.periodTo &&
      budget.currency.toUpperCase() === currency,
  );
  if (conflict) return "conflict";
  return null;
}

/** Converts a valid draft to the API payload with amount in minor units. */
export function toBudgetInput(draft: BudgetDraft): CreateBudgetInput {
  const currency = draft.currency.trim().toUpperCase();
  const minor = toMinorUnits(draft.amount, currency) ?? 0;
  return {
    periodFrom: draft.periodFrom,
    periodTo: draft.periodTo,
    currency,
    amount: minor,
    note: draft.note.trim() ? draft.note.trim() : null,
  };
}

export function budgetDraft(budget: BudgetRecord): BudgetDraft {
  const digits = currencyMinorDigits(budget.currency);
  return {
    periodFrom: budget.periodFrom,
    periodTo: budget.periodTo,
    currency: budget.currency,
    amount: (budget.amount / 10 ** digits).toFixed(digits),
    note: budget.note ?? "",
  };
}

export function defaultBudgetVariancePeriod(now: Date = new Date()): {
  from: string;
  to: string;
} {
  const period = defaultStatementPeriod(now);
  return { from: period.periodStart, to: period.periodEnd };
}

export type BudgetVarianceRangeError = "fromInvalid" | "toInvalid" | "rangeInvalid";

export function validateBudgetVarianceRange(
  from: string,
  to: string,
): BudgetVarianceRangeError | null {
  if (from && !isDateOnly(from)) return "fromInvalid";
  if (to && !isDateOnly(to)) return "toInvalid";
  if (from && to && from > to) return "rangeInvalid";
  return null;
}

export function isBudgetConflict(error: unknown): boolean {
  return error instanceof ApiError && error.code === "CONFLICT";
}
