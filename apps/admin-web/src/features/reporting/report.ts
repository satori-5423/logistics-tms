import { validateDateRange } from "@logistics/ui-kit";

export {
  defaultReportingPeriod,
  formatHours,
  formatPercent,
  formatRevenue,
  isDateOnly,
  isUnroutedRouteLabel,
} from "@logistics/ui-kit";
export { isForbidden } from "@logistics/ui-kit";

export const REPORTING_GROUP_BYS = ["customer", "route", "day"] as const;
export type ReportingGroupByValue = (typeof REPORTING_GROUP_BYS)[number];

export const REPORTING_OPERATIONS_GROUP_BYS = ["warehouse", "customer", "day"] as const;
export type ReportingOperationsGroupByValue = (typeof REPORTING_OPERATIONS_GROUP_BYS)[number];

export type ReportingRangeError = "fromInvalid" | "toInvalid" | "rangeInvalid";

export function validateReportingRange(from: string, to: string): ReportingRangeError | null {
  return validateDateRange(from, to);
}

