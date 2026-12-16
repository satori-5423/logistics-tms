import { formatMoney, formatNumber } from "@logistics/i18n";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type DateRangeError = "fromInvalid" | "toInvalid" | "rangeInvalid" | null;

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

/** Inclusive date range validation shared by report and filter forms. */
export function validateDateRange(from: string, to: string): DateRangeError {
  if (!isDateOnly(from)) return "fromInvalid";
  if (!isDateOnly(to)) return "toInvalid";
  if (from > to) return "rangeInvalid";
  return null;
}

/** First day of the current month through today on the Asia/Shanghai calendar. */
export function defaultReportingPeriod(now: Date = new Date()): { from: string; to: string } {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

/** Route rows for orders without both cities are rendered as a stable label. */
export function isUnroutedRouteLabel(label: string): boolean {
  return label.trim() === "? -> ?";
}

export function formatRevenue(amount: number, currency: string, locale = "en"): string {
  return formatMoney({ amount, currency }, { locale });
}

export function formatPercent(
  rate: number | null,
  locale: string,
  empty: string | null = null,
): string | null {
  if (rate === null) return empty;
  return formatNumber(rate, { locale, style: "percent", maximumFractionDigits: 1 });
}

export function formatHours(
  hours: number | null,
  locale: string,
  empty: string | null = null,
): string | null {
  if (hours === null) return empty;
  return formatNumber(hours, { locale, maximumFractionDigits: 1 });
}
