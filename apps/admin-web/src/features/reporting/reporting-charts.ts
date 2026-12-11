import type { ReportingSummaryRow } from "@logistics/contracts";
import type { ReportingGroupByValue } from "./report.ts";
import { isUnroutedRouteLabel } from "./report.ts";

export type SummaryChartMetric = "orders" | "revenue";

export interface SummaryChartPoint {
  label: string;
  value: number;
}

function baseLabel(
  row: ReportingSummaryRow,
  groupBy: ReportingGroupByValue,
  unroutedLabel: string,
): string {
  return groupBy === "route" && isUnroutedRouteLabel(row.label) ? unroutedLabel : row.label;
}

/**
 * Converts summary rows to chart points. Duplicate group labels (for example
 * the same customer split across currencies) keep their currency suffix so
 * bars and pie slices stay distinguishable.
 */
export function summaryChartPoints(
  rows: readonly ReportingSummaryRow[],
  metric: SummaryChartMetric,
  groupBy: ReportingGroupByValue,
  unroutedLabel: string,
): SummaryChartPoint[] {
  const labelled = rows.map((row) => ({
    row,
    label: baseLabel(row, groupBy, unroutedLabel),
  }));
  const counts = new Map<string, number>();
  for (const item of labelled) {
    counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
  }
  return labelled.map(({ row, label }) => ({
    label: (counts.get(label) ?? 0) > 1 ? `${label} (${row.currency})` : label,
    value: metric === "orders" ? row.orderCount : row.revenueAmount,
  }));
}
