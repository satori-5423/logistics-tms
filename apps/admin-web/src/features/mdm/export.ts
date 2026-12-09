/** Cells that start with these characters can be interpreted as formulas by spreadsheets. */
const FORMULA_PREFIX = /^[=+\-@]/;

export type CsvCell = string | number | boolean | null | undefined;

/**
 * Escapes one CSV cell and neutralises formula injection: a leading `=`, `+`,
 * `-` or `@` is prefixed with `'`, then the usual comma/quote/newline quoting
 * is applied.
 */
export function escapeCsvCell(value: CsvCell): string {
  const text = value === null || value === undefined ? "" : String(value);
  const guarded = FORMULA_PREFIX.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/** Builds a CRLF-terminated CSV document, the format spreadsheets expect. */
export function toCsv(headers: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) lines.push(row.map(escapeCsvCell).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/** Page size used when walking a paginated list endpoint for an export. */
export const EXPORT_PAGE_SIZE = 200;

/**
 * Walks a paginated list endpoint until every row reported by `total` is
 * collected, so exports contain the whole master data set.
 */
export async function collectAllPages<T>(
  fetchPage: (page: number) => Promise<{ items: T[]; total: number }>,
): Promise<T[]> {
  const collected: T[] = [];
  for (let page = 1; ; page += 1) {
    const result = await fetchPage(page);
    collected.push(...result.items);
    if (result.items.length === 0 || collected.length >= result.total) return collected;
  }
}

/** Date-stamped file name, for example `customers-2026-12-09.csv`. */
export function buildCsvFileName(prefix: string, date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${prefix}-${year}-${month}-${day}.csv`;
}

/** Triggers a browser download; the BOM keeps non-ASCII text readable in Excel. */
export function downloadCsv(fileName: string, csv: string): void {
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
