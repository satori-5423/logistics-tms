import type { LanguageCode } from "./index.ts";

/** Default time zone for logistics operations. Callers can override it per call. */
export const DEFAULT_TIME_ZONE = "Asia/Shanghai";

/** Default settlement currency. Callers can override it per call. */
export const DEFAULT_CURRENCY = "CNY";

/** Default UI locale, matching the i18next fallback language. */
export const DEFAULT_LOCALE: LanguageCode = "en";

export type LocaleInput = LanguageCode | (string & {});

export type DateInput = Date | string | number;

export interface FormatDateTimeOptions {
  locale?: LocaleInput;
  timeZone?: string;
  dateStyle?: "full" | "long" | "medium" | "short";
  timeStyle?: "full" | "long" | "medium" | "short";
}

export interface FormatDateOptions {
  locale?: LocaleInput;
  timeZone?: string;
  dateStyle?: "full" | "long" | "medium" | "short";
}

export interface FormatNumberOptions extends Intl.NumberFormatOptions {
  locale?: LocaleInput;
}

export interface MoneyInput {
  /** Amount in minor units of the currency, for example cents. */
  amount: number;
  /** ISO 4217 currency code. */
  currency: string;
}

export interface FormatMoneyOptions extends Omit<Intl.NumberFormatOptions, "style" | "currency"> {
  locale?: LocaleInput;
  /** Used when the amount is passed as a plain number; ignored for MoneyInput objects. */
  currency?: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const LOCALE_ALIASES: Record<string, string> = {
  en: "en-US",
  ja: "ja-JP",
};

function resolveLocale(locale: LocaleInput | undefined): string {
  if (!locale) return LOCALE_ALIASES[DEFAULT_LOCALE] ?? DEFAULT_LOCALE;
  return LOCALE_ALIASES[locale] ?? locale;
}

function toDate(value: DateInput): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date: ${String(value)}`);
  }
  return date;
}

function currencyFractionDigitsInternal(currency: string, locale: string): number {
  return (
    new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2
  );
}

/** ISO 4217 minor-unit digits for a currency in a locale; unknown codes fall back to 2. */
export function currencyFractionDigits(
  currency: string,
  locale: LocaleInput = DEFAULT_LOCALE,
): number {
  try {
    return currencyFractionDigitsInternal(currency, resolveLocale(locale));
  } catch {
    return 2;
  }
}

/**
 * Formats a timestamp with the locale's date and time conventions.
 * Defaults to the Asia/Shanghai time zone.
 */
export function formatDateTime(value: DateInput, options: FormatDateTimeOptions = {}): string {
  const { locale, timeZone = DEFAULT_TIME_ZONE, dateStyle = "medium", timeStyle = "medium" } = options;
  return new Intl.DateTimeFormat(resolveLocale(locale), { timeZone, dateStyle, timeStyle }).format(toDate(value));
}

/**
 * Formats a calendar date or timestamp with the locale's date conventions.
 * Date-only strings (YYYY-MM-DD) are calendar values and are not shifted by the time zone.
 * Other timestamps default to the Asia/Shanghai time zone.
 */
export function formatDate(value: DateInput, options: FormatDateOptions = {}): string {
  const { locale, dateStyle = "medium" } = options;
  const timeZone =
    typeof value === "string" && DATE_ONLY.test(value) ? "UTC" : (options.timeZone ?? DEFAULT_TIME_ZONE);
  return new Intl.DateTimeFormat(resolveLocale(locale), { timeZone, dateStyle }).format(toDate(value));
}

/** Formats a number with locale-aware grouping and decimal separators. */
export function formatNumber(value: number, options: FormatNumberOptions = {}): string {
  const { locale, ...intlOptions } = options;
  return new Intl.NumberFormat(resolveLocale(locale), intlOptions).format(value);
}

/**
 * Formats money stored in minor units, for example `{ amount: 12345, currency: "CNY" }`
 * is rendered as 123.45. Fraction digits follow the currency (JPY has 0, KWD has 3).
 */
export function formatMoney(value: number | MoneyInput, options: FormatMoneyOptions = {}): string {
  const { locale, currency: currencyOption, ...intlOptions } = options;
  const money = typeof value === "number" ? { amount: value, currency: currencyOption } : value;
  const currency = money.currency ?? DEFAULT_CURRENCY;
  const resolvedLocale = resolveLocale(locale);
  const fractionDigits = currencyFractionDigitsInternal(currency, resolvedLocale);
  return new Intl.NumberFormat(resolvedLocale, {
    style: "currency",
    currency,
    ...intlOptions,
  }).format(money.amount / 10 ** fractionDigits);
}
