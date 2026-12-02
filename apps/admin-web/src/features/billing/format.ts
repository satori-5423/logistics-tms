import type { Money } from "@logistics/contracts";
import { currencyMinorDigits } from "./rate-cards.ts";

/** Formats integer minor units using the currency's own fraction digits. */
export function formatMoney(money: Money): string {
  const digits = currencyMinorDigits(money.currency);
  return `${(money.amount / 10 ** digits).toFixed(digits)} ${money.currency}`;
}

export function formatPeriod(periodStart: string, periodEnd: string): string {
  return `${periodStart} - ${periodEnd}`;
}

export function formatTimestamp(value: string, locale: string): string {
  return new Date(value).toLocaleString(locale);
}
