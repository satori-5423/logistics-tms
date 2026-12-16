import { formatNumber } from "@logistics/i18n";
import { isDateOnly } from "@logistics/ui-kit";

export { isDateOnly };

export type TemperatureRangeError = "fromInvalid" | "toInvalid" | "rangeInvalid";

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
