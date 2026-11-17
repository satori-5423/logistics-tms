import type { ReportingOperationsRow, ReportingSummaryRow } from "@logistics/contracts";

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (text === "") return "";
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

const SUMMARY_HEADERS = [
  "key",
  "label",
  "orderCount",
  "deliveredCount",
  "cancelledCount",
  "revenueAmount",
  "currency",
];

const OPERATIONS_HEADERS = [
  "key",
  "label",
  "orderCount",
  "shippedCount",
  "deliveredCount",
  "cancelledCount",
  "avgShipHours",
  "avgDeliveryHours",
];

function rowsToCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function summaryCsv(rows: readonly ReportingSummaryRow[]): string {
  return rowsToCsv(
    SUMMARY_HEADERS,
    rows.map((row) => [
      row.key,
      row.label,
      row.orderCount,
      row.deliveredCount,
      row.cancelledCount,
      row.revenueAmount,
      row.currency,
    ]),
  );
}

export function operationsCsv(rows: readonly ReportingOperationsRow[]): string {
  return rowsToCsv(
    OPERATIONS_HEADERS,
    rows.map((row) => [
      row.key,
      row.label,
      row.orderCount,
      row.shippedCount,
      row.deliveredCount,
      row.cancelledCount,
      row.avgShipHours ?? "",
      row.avgDeliveryHours ?? "",
    ]),
  );
}
