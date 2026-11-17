import type { ReportingGroupBy, ReportingOperationsGroupBy } from "@logistics/contracts";

const DAY_MS = 24 * 60 * 60 * 1000;
const REPORT_TZ_OFFSET = "+08:00";

/**
 * Inclusive calendar dates in Asia/Shanghai become a half-open UTC interval.
 * Reporting dates are what staff type in the UI, not server-local dates.
 */
export function rangeBounds(from: string, to: string): { start: string; end: string } {
  const start = new Date(`${from}T00:00:00${REPORT_TZ_OFFSET}`);
  const end = new Date(`${to}T00:00:00${REPORT_TZ_OFFSET}`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error("invalid reporting date");
  }
  return { start: start.toISOString(), end: new Date(end.getTime() + DAY_MS).toISOString() };
}

export function isValidRange(from: string, to: string): boolean {
  return from <= to;
}

/** SQL grouping expression; the enum keeps this out of user input. */
export function groupExpression(groupBy: ReportingGroupBy): string {
  switch (groupBy) {
    case "customer":
      return "o.customer_id::text";
    case "route":
      return "coalesce(o.origin_city, '?') || ' -> ' || coalesce(o.destination_city, '?')";
    case "day":
      return "to_char(o.created_at at time zone 'Asia/Shanghai', 'YYYY-MM-DD')";
  }
}

/** SQL grouping expression for the operational report. */
export function operationsGroupExpression(groupBy: ReportingOperationsGroupBy): string {
  switch (groupBy) {
    case "warehouse":
      return "o.warehouse_id::text";
    case "customer":
      return "o.customer_id::text";
    case "day":
      return "to_char(o.created_at at time zone 'Asia/Shanghai', 'YYYY-MM-DD')";
  }
}
