import type { OrderLineInput, StockShortage } from "@logistics/contracts";
import type { OrderDraft } from "./order-form.ts";

/** Lines that are complete enough to check availability. */
export function sourcingLines(draft: OrderDraft): OrderLineInput[] {
  return draft.lines
    .filter((line) => {
      const quantity = Number(line.quantity);
      return Boolean(line.itemId) && Number.isInteger(quantity) && quantity > 0;
    })
    .map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) }));
}

export function sourcingRequest(draft: OrderDraft): { lines: OrderLineInput[] } | null {
  const lines = sourcingLines(draft);
  return lines.length === 0 ? null : { lines };
}

export interface ShortageSummary {
  items: number;
  units: number;
}

export function summarizeShortages(shortages: readonly StockShortage[]): ShortageSummary {
  return shortages.reduce(
    (acc, shortage) => {
      const missing = Math.max(0, shortage.requested - shortage.available);
      if (missing > 0) {
        acc.items += 1;
        acc.units += missing;
      }
      return acc;
    },
    { items: 0, units: 0 },
  );
}
