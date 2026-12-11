/**
 * Timestamp helpers shared by the inbound module.
 *
 * node-postgres parses `date` columns into a Date at local midnight, so
 * ISO/UTC formatting would shift the calendar day in non-UTC timezones.
 */

export function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  if (typeof value === "string") return value.slice(0, 10);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
