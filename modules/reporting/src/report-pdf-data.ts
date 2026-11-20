import type {
  ReportingKpiRow,
  ReportingOperationsRow,
  ReportingSummaryRow,
} from "@logistics/contracts";
import type { ReportPdfInput } from "./report-pdf.ts";

function money(amount: number, currency: string): string {
  const digits = currency === "JPY" ? 0 : 2;
  return `${(amount / 10 ** digits).toFixed(digits)} ${currency}`;
}

function hours(value: number | null): string {
  return value === null ? "-" : value.toFixed(2);
}

function percent(value: number | null): string {
  return value === null ? "-" : `${(value * 100).toFixed(1)}%`;
}

export function summaryPdf(
  rows: readonly ReportingSummaryRow[],
  range: { from: string; to: string; groupBy: string },
): ReportPdfInput {
  return {
    title: "Reporting summary",
    subtitle: `${range.from} to ${range.to} / grouped by ${range.groupBy}`,
    columns: [
      { header: "Group", width: 240 },
      { header: "Orders", width: 80, align: "right" },
      { header: "Delivered", width: 80, align: "right" },
      { header: "Cancelled", width: 80, align: "right" },
      { header: "Revenue", width: 120, align: "right" },
      { header: "Currency", width: 80, align: "right" },
    ],
    rows: rows.map((row) => [
      row.label,
      String(row.orderCount),
      String(row.deliveredCount),
      String(row.cancelledCount),
      money(row.revenueAmount, row.currency),
      row.currency,
    ]),
  };
}

export function operationsPdf(
  rows: readonly ReportingOperationsRow[],
  range: { from: string; to: string; groupBy: string },
): ReportPdfInput {
  return {
    title: "Operational throughput",
    subtitle: `${range.from} to ${range.to} / grouped by ${range.groupBy}`,
    columns: [
      { header: "Group", width: 230 },
      { header: "Orders", width: 70, align: "right" },
      { header: "Shipped", width: 70, align: "right" },
      { header: "Delivered", width: 80, align: "right" },
      { header: "Cancelled", width: 80, align: "right" },
      { header: "Avg ship h", width: 90, align: "right" },
      { header: "Avg delivery h", width: 110, align: "right" },
    ],
    rows: rows.map((row) => [
      row.label,
      String(row.orderCount),
      String(row.shippedCount),
      String(row.deliveredCount),
      String(row.cancelledCount),
      hours(row.avgShipHours),
      hours(row.avgDeliveryHours),
    ]),
  };
}

export function kpiPdf(
  rows: readonly ReportingKpiRow[],
  range: { from: string; to: string; groupBy: string },
): ReportPdfInput {
  return {
    title: "KPI report",
    subtitle: `${range.from} to ${range.to} / grouped by ${range.groupBy}`,
    columns: [
      { header: "Group", width: 150 },
      { header: "Orders", width: 55, align: "right" },
      { header: "Delivered", width: 65, align: "right" },
      { header: "Promised", width: 65, align: "right" },
      { header: "On time", width: 60, align: "right" },
      { header: "OTIF", width: 55, align: "right" },
      { header: "Perfect", width: 60, align: "right" },
      { header: "Perfect rate", width: 80, align: "right" },
      { header: "Exceptions", width: 70, align: "right" },
      { header: "Exception rate", width: 80, align: "right" },
    ],
    rows: rows.map((row) => [
      row.label,
      String(row.orderCount),
      String(row.deliveredCount),
      String(row.promisedDeliveredCount),
      String(row.onTimeDeliveredCount),
      percent(row.otifRate),
      String(row.perfectOrderCount),
      percent(row.perfectOrderRate),
      String(row.exceptionCount),
      percent(row.exceptionRate),
    ]),
  };
}
