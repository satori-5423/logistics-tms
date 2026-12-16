import {
  defaultReportingPeriod as sharedDefaultReportingPeriod,
  formatHours as sharedFormatHours,
  formatPercent as sharedFormatPercent,
  validateDateRange,
} from "@logistics/ui-kit";

export { formatRevenue, isDateOnly, isUnroutedRouteLabel } from "@logistics/ui-kit";

export const SUMMARY_GROUPS = ["day", "route"] as const;
export type SummaryGroup = (typeof SUMMARY_GROUPS)[number];

export const OPERATIONS_GROUPS = ["day", "warehouse"] as const;
export type OperationsGroup = (typeof OPERATIONS_GROUPS)[number];

export type ReportRangeError = "fromInvalid" | "toInvalid" | "rangeInvalid" | null;

export function validateReportRange(from: string, to: string): ReportRangeError {
  return validateDateRange(from, to);
}

/** First day of the current month through today on the Asia/Shanghai calendar. */
export function defaultReportPeriod(now: Date = new Date()): { from: string; to: string } {
  return sharedDefaultReportingPeriod(now);
}

export function formatPercent(rate: number | null, locale: string): string {
  return sharedFormatPercent(rate, locale, "-") ?? "-";
}

export function formatHours(hours: number | null, locale: string): string {
  return sharedFormatHours(hours, locale, "-") ?? "-";
}
