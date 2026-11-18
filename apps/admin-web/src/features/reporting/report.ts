import { formatMoney, formatNumber } from "@logistics/i18n";
import { ApiError } from "@logistics/api-client";

export const REPORTING_GROUP_BYS = ["customer", "route", "day"] as const;
export type ReportingGroupByValue = (typeof REPORTING_GROUP_BYS)[number];

export const REPORTING_OPERATIONS_GROUP_BYS = ["warehouse", "customer", "day"] as const;
export type ReportingOperationsGroupByValue = (typeof REPORTING_OPERATIONS_GROUP_BYS)[number];

export type ReportingRangeError = "fromInvalid" | "toInvalid" | "rangeInvalid";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Calendar date (YYYY-MM-DD) that actually exists. */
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

/**
 * Default reporting period: the first day of the current month through today,
 * using the Asia/Shanghai calendar day the API uses.
 */
export function defaultReportingPeriod(now: Date = new Date()): {
  from: string;
  to: string;
} {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

export function validateReportingRange(from: string, to: string): ReportingRangeError | null {
  if (!isDateOnly(from)) return "fromInvalid";
  if (!isDateOnly(to)) return "toInvalid";
  if (from > to) return "rangeInvalid";
  return null;
}

export function formatRevenue(amount: number, currency: string, locale = "en"): string {
  return formatMoney({ amount, currency }, { locale });
}

export function formatHours(hours: number | null, locale: string): string | null {
  if (hours === null) return null;
  return formatNumber(hours, { locale, maximumFractionDigits: 1 });
}

export function formatPercent(rate: number | null, locale: string): string | null {
  if (rate === null) return null;
  return formatNumber(rate, { locale, style: "percent", maximumFractionDigits: 1 });
}

/** Route rows for orders without both cities are rendered as a stable label. */
export function isUnroutedRouteLabel(label: string): boolean {
  return label.trim() === "? -> ?";
}

/** Permission failures need a localized block instead of the raw API message. */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.code === "FORBIDDEN";
}
