import type { Money } from "@logistics/contracts";

/** Formats integer minor units as a decimal amount with its currency code. */
export function formatMoney(money: Money): string {
  return `${(money.amount / 100).toFixed(2)} ${money.currency}`;
}

export function formatPeriod(periodStart: string, periodEnd: string): string {
  return `${periodStart} - ${periodEnd}`;
}

export function formatTimestamp(value: string, locale: string): string {
  return new Date(value).toLocaleString(locale);
}
