import { formatNumber } from "@logistics/i18n";

export type TemperatureRangeError = "fromInvalid" | "toInvalid" | "rangeInvalid";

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

export function validateTemperatureRange(
  from: string,
  to: string,
): TemperatureRangeError | null {
  if (from && !isDateOnly(from)) return "fromInvalid";
  if (to && !isDateOnly(to)) return "toInvalid";
  if (from && to && from > to) return "rangeInvalid";
  return null;
}

/** The API filters on timestamps, so date inputs become UTC day boundaries. */
export function temperatureAlertQuery(
  from: string,
  to: string,
): { from?: string; to?: string } {
  const query: { from?: string; to?: string } = {};
  if (from) query.from = `${from}T00:00:00.000Z`;
  if (to) query.to = `${to}T23:59:59.999Z`;
  return query;
}

export function formatTemperature(value: number, locale: string): string {
  return formatNumber(value, {
    locale,
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}
