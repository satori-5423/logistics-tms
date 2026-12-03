const FORMULA_PREFIX = /^[=+\-@]/;

/**
 * Escapes one CSV cell and neutralises formula injection: a leading `=`, `+`,
 * `-` or `@` is prefixed with `'`, then the usual comma/quote/newline quoting
 * is applied.
 */
export function escapeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (FORMULA_PREFIX.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
