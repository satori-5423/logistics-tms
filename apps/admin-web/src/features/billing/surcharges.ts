import { formatNumber } from "@logistics/i18n";

/** Converts a decimal percentage (5.5) to basis points (550). */
export function toPercentBp(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  const percent = Number(text);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  return Math.round(percent * 100);
}

export function formatPercentBp(percentBp: number | null, locale: string): string | null {
  if (percentBp === null) return null;
  return formatNumber(percentBp / 10_000, {
    locale,
    style: "percent",
    maximumFractionDigits: 2,
  });
}

export function surchargeRoute(origin: string | null, destination: string | null): string {
  return `${origin ?? "*"} -> ${destination ?? "*"}`;
}

export function isValidSurchargePeriod(from: string, to: string): boolean {
  return !from || !to || from <= to;
}

export function hasSurchargeNote(note: string): boolean {
  return note.trim().length > 0;
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
