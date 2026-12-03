import { downloadBlob } from "@logistics/ui-kit";

export function downloadCsv(filename: string, csv: string): void {
  downloadBlob(filename, new Blob([csv], { type: "text/csv;charset=utf-8" }));
}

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
