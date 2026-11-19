import type { AsnLine, AsnStatus } from "@logistics/api-client";
import type { Item } from "@logistics/contracts";

export function canReceiveAsn(status: AsnStatus): boolean {
  return status === "EXPECTED" || status === "PARTIAL";
}

export type ScanResult =
  | { ok: true; line: AsnLine }
  | { ok: false; reason: "notFound" | "full" };

/**
 * Matches a scanned code against item SKUs (case-insensitive) and returns the
 * first matching ASN line that still has quantity left in the current draft.
 */
export function findScannableLine(
  lines: readonly AsnLine[],
  items: readonly Pick<Item, "id" | "sku">[],
  scanned: string,
  draft: Readonly<Record<string, number>>,
): ScanResult {
  const code = scanned.trim().toLowerCase();
  if (code === "") return { ok: false, reason: "notFound" };
  const itemIds = new Set(
    items.filter((item) => item.sku.trim().toLowerCase() === code).map((item) => item.id),
  );
  const matches = lines.filter((line) => itemIds.has(line.itemId));
  if (matches.length === 0) return { ok: false, reason: "notFound" };
  const line = matches.find((entry) => entry.remainingQuantity - (draft[entry.id] ?? 0) > 0);
  return line ? { ok: true, line } : { ok: false, reason: "full" };
}

/** Manual quantities must be whole numbers between 1 and the remaining amount. */
export function parseReceiveQuantity(value: string, remaining: number): number | null {
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const quantity = Number(text);
  return quantity > 0 && quantity <= remaining ? quantity : null;
}
