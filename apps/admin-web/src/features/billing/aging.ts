import { formatMoney } from "@logistics/i18n";
import type { Customer } from "@logistics/contracts";
import { ApiError } from "@logistics/api-client";

export interface AgingRow {
  customerId: string;
  currency: string;
  days0To30: number;
  days31To60: number;
  days61To90: number;
  daysOver90: number;
  total: number;
}

/** Default aging date in the Asia/Shanghai calendar used by the API. */
export function defaultAgingAsOf(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function formatAgingMoney(amount: number, currency: string, locale = "en"): string {
  return formatMoney({ amount, currency }, { locale });
}

/** Permission failures need a localized block instead of the raw API message. */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.code === "FORBIDDEN";
}

/** Loads every customer page so aging rows never fall back to a raw UUID. */
export async function fetchAllCustomers(
  loadPage: (query: { page: number; pageSize: number }) => Promise<{
    items: Customer[];
    total: number;
  }>,
  pageSize = 200,
): Promise<Customer[]> {
  const customers: Customer[] = [];
  for (let page = 1; ; page += 1) {
    const result = await loadPage({ page, pageSize });
    customers.push(...result.items);
    if (result.items.length === 0 || customers.length >= result.total) break;
  }
  return customers;
}
