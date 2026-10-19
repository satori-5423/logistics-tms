import { ApiError } from "@logistics/api-client";

/** State of the "active" select in the carrier rate filters. */
export type CarrierRateActiveFilter = "all" | "active" | "archived";

export interface CarrierRateFilterState {
  carrierId: string;
  originCity: string;
  destinationCity: string;
  serviceLevel: string;
  active: CarrierRateActiveFilter;
}

export const EMPTY_CARRIER_RATE_FILTERS: CarrierRateFilterState = {
  carrierId: "",
  originCity: "",
  destinationCity: "",
  serviceLevel: "",
  active: "all",
};

/** Currencies the console can quote rates in; minor units follow the currency. */
export const RATE_CURRENCIES = ["CNY", "USD", "EUR", "JPY", "HKD"] as const;

/** Builds the list query, dropping empty filters so the API keeps its defaults. */
export function toCarrierRateQuery(
  filters: CarrierRateFilterState,
  page: number,
  pageSize: number,
): {
  carrierId?: string;
  originCity?: string;
  destinationCity?: string;
  serviceLevel?: string;
  active?: boolean;
  page: number;
  pageSize: number;
} {
  const originCity = filters.originCity.trim();
  const destinationCity = filters.destinationCity.trim();
  const serviceLevel = filters.serviceLevel.trim();
  return {
    ...(filters.carrierId ? { carrierId: filters.carrierId } : {}),
    ...(originCity ? { originCity } : {}),
    ...(destinationCity ? { destinationCity } : {}),
    ...(serviceLevel ? { serviceLevel } : {}),
    ...(filters.active === "all" ? {} : { active: filters.active === "active" }),
    page,
    pageSize,
  };
}

export function hasActiveRateFilters(filters: CarrierRateFilterState): boolean {
  return Boolean(
    filters.carrierId ||
      filters.originCity.trim() ||
      filters.destinationCity.trim() ||
      filters.serviceLevel.trim() ||
      filters.active !== "all",
  );
}

/** Fraction digits of a currency, so the form can convert major to minor units. */
export function currencyFractionDigits(currency: string): number {
  try {
    const options = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions();
    return options.maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/**
 * Converts what the operator types ("123.45") into the minor units the API
 * stores (12345). Returns null when the value does not fit the currency.
 */
export function parseAmountToMinor(value: string, currency: string): number | null {
  const digits = currencyFractionDigits(currency);
  const text = value.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > digits) return null;
  const minor = Number(`${whole}${fraction.padEnd(digits, "0")}`);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Renders minor units back into the major-unit text used by the form. */
export function formatAmountInput(amount: number, currency: string): string {
  const digits = currencyFractionDigits(currency);
  if (digits === 0) return String(amount);
  const text = String(amount).padStart(digits + 1, "0");
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/** An empty bound is open-ended; otherwise the window must not be inverted. */
export function isValidValidityWindow(validFrom: string, validTo: string): boolean {
  if (!validFrom || !validTo) return true;
  return validFrom <= validTo;
}

export function isValidTransitDays(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  return /^\d+$/.test(text) && Number(text) > 0;
}

/** Error code of an API failure, if the server returned one. */
export function rateErrorCode(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined;
}

export function rateErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
