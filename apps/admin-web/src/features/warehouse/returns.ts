import type {
  CreateReturnInput,
  DisposeReturnInput,
  ReturnDisposition,
  ReturnStatus,
} from "@logistics/api-client";
import type { Order } from "@logistics/contracts";

export function defaultReturnNo(reference: string): string {
  return `RET-${reference}`;
}

export interface ReturnDraftLine {
  itemId: string;
  itemName: string;
  batch: string | null;
  expiryDate: string | null;
  maxQuantity: number;
  quantity: string;
}

/** Order lines start with their full ordered quantity, which can be lowered. */
export function buildReturnDraft(order: Pick<Order, "lines">): ReturnDraftLine[] {
  return order.lines.map((line) => ({
    itemId: line.itemId,
    itemName: line.itemName,
    batch: line.batch,
    expiryDate: line.expiryDate,
    maxQuantity: line.quantity,
    quantity: String(line.quantity),
  }));
}

/** Return quantities must be whole numbers between 1 and the ordered quantity. */
export function parseReturnQuantity(value: string, maximum: number): number | null {
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const quantity = Number(text);
  return quantity >= 1 && quantity <= maximum ? quantity : null;
}

export function buildReturnInput(params: {
  order: Pick<Order, "reference" | "customerId" | "warehouseId">;
  returnNo: string;
  draft: readonly ReturnDraftLine[];
}): CreateReturnInput | null {
  const returnNo = params.returnNo.trim();
  if (returnNo === "" || params.draft.length === 0) return null;
  const lines: CreateReturnInput["lines"] = [];
  for (const line of params.draft) {
    const quantity = parseReturnQuantity(line.quantity, line.maxQuantity);
    if (quantity === null) return null;
    lines.push({
      itemId: line.itemId,
      quantity,
      ...(line.batch ? { batch: line.batch } : {}),
      ...(line.expiryDate ? { expiryDate: line.expiryDate } : {}),
    });
  }
  return {
    returnNo,
    customerId: params.order.customerId,
    originalOrderNo: params.order.reference,
    warehouseId: params.order.warehouseId,
    lines,
  };
}

export function canDisposeReturn(status: ReturnStatus): boolean {
  return status === "RECEIVED";
}

export function defaultDispositions(
  lines: readonly { id: string }[],
): Record<string, ReturnDisposition> {
  const decisions: Record<string, ReturnDisposition> = {};
  for (const line of lines) decisions[line.id] = "GOOD";
  return decisions;
}

/** Every line needs a disposition before the receipt can be disposed. */
export function buildDisposeInput(
  lines: readonly { id: string }[],
  decisions: Readonly<Record<string, ReturnDisposition>>,
): DisposeReturnInput | null {
  if (lines.length === 0) return null;
  const input: DisposeReturnInput["lines"] = [];
  for (const line of lines) {
    const disposition = decisions[line.id];
    if (!disposition) return null;
    input.push({ lineId: line.id, disposition });
  }
  return { lines: input };
}
