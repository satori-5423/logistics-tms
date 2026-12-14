import type { CustomerStockItem } from "@logistics/api-client";

export function displayItemName(
  item: Pick<CustomerStockItem, "itemId" | "itemName">,
): string {
  const name = item.itemName?.trim();
  return name ? name : item.itemId;
}

export function displayBatch(batch: string | null | undefined): string {
  const value = typeof batch === "string" ? batch.trim() : "";
  return value || "-";
}

/** Shortens opaque ids for compact cards while keeping full values in title text. */
export function shortId(value: string, max = 12): string {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max)}...`;
}
