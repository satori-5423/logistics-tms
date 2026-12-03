import { downloadBlob } from "@logistics/ui-kit";

/** Triggers a client-side download for CSV text returned by the billing API. */
export function downloadCsv(filename: string, csv: string): void {
  downloadBlob(filename, new Blob([csv], { type: "text/csv;charset=utf-8" }));
}
