/**
 * Saves binary content returned by the API under a business filename. The
 * object URL is revoked on the next tick after the anchor click so Safari has
 * time to start the download.
 */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Saves CSV text as a download; `bom` adds UTF-8 BOM for Excel. */
export function downloadCsv(
  filename: string,
  csv: string,
  options: { bom?: boolean } = {},
): void {
  downloadBlob(
    filename,
    new Blob([options.bom ? `\uFEFF${csv}` : csv], { type: "text/csv;charset=utf-8" }),
  );
}
