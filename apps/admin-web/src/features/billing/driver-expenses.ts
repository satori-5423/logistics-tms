import type { DriverExpenseStatus } from "@logistics/api-client";

export const DRIVER_EXPENSE_STATUSES = ["SUBMITTED", "APPROVED", "REJECTED"] as const;

export type DriverExpenseStatusFilter = "" | DriverExpenseStatus;

/** Trim empty review notes to null so the API stores no note. */
export function reviewNotePayload(value: string): string | null {
  const note = value.trim();
  return note ? note : null;
}
