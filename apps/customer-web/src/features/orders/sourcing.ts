import type { OrderLineInput } from "@logistics/contracts";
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
