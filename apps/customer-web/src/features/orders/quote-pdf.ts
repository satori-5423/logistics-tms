/** Stable business filename for a downloaded freight quote PDF. */
export function quotePdfFilename(date: Date = new Date()): string {
  return `freight-quote-${date.toISOString().slice(0, 10)}.pdf`;
}
