import type { Order } from "@logistics/contracts";

/**
 * Builds the customer self-service order input for "reorder": keep the source
 * warehouse and item quantities, drop the requested date and annotate the
 * remark with the original reference.
 */
export function reorderInput(order: Pick<Order, "warehouseId" | "lines">, remark: string) {
  return {
    warehouseId: order.warehouseId,
    remark,
    lines: order.lines.map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity,
    })),
  };
}
