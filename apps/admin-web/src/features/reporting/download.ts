export { downloadCsv } from "@logistics/ui-kit";

export function reportingCsvFilename(
  kind: "summary" | "operations",
  from: string,
  to: string,
): string {
  return `report-${kind}-${from}-${to}.csv`;
}

export function reportingPdfFilename(
  kind: "summary" | "operations" | "kpi",
  from: string,
  to: string,
): string {
  return `report-${kind}-${from}-${to}.pdf`;
}
