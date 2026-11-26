import { formatMoney, formatNumber } from "@logistics/i18n";

export const SUMMARY_GROUPS = ["day", "route"] as const;
export type SummaryGroup = (typeof SUMMARY_GROUPS)[number];

export const OPERATIONS_GROUPS = ["day", "warehouse"] as const;
export type OperationsGroup = (typeof OPERATIONS_GROUPS)[number];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnly(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day
  );
}

export type ReportRangeError = "fromInvalid" | "toInvalid" | "rangeInvalid" | null;

export function validateReportRange(from: string, to: string): ReportRangeError {
  if (!isDateOnly(from)) return "fromInvalid";
  if (!isDateOnly(to)) return "toInvalid";
  if (from > to) return "rangeInvalid";
  return null;
}

/** First day of the current month through today on the Asia/Shanghai calendar. */
export function defaultReportPeriod(now: Date = new Date()): { from: string; to: string } {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

export function formatRevenue(amount: number, currency: string, locale: string): string {
  return formatMoney({ amount, currency }, { locale });
}

export function formatPercent(rate: number | null, locale: string): string {
  return rate === null ? "-" : formatNumber(rate, { locale, style: "percent", maximumFractionDigits: 1 });
}

export function formatHours(hours: number | null, locale: string): string {
  return hours === null ? "-" : formatNumber(hours, { locale, maximumFractionDigits: 1 });
}

/** Route rows for orders without both city ends use a stable placeholder label. */
export function isUnroutedRouteLabel(label: string): boolean {
  return label.trim() === "? -> ?";
}
