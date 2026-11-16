export interface DraftOrderLine {
  itemId: string;
  quantity: string;
}

export interface OrderDraft {
  warehouseId: string;
  requestedDate: string;
  remark: string;
  lines: DraftOrderLine[];
}

export interface OrderDraftIssues {
  noLines: boolean;
  warehouse: boolean;
  items: Record<number, boolean>;
  quantities: Record<number, boolean>;
  date: boolean;
  remark: boolean;
}

export const EMPTY_ORDER_DRAFT: OrderDraft = {
  warehouseId: "",
  requestedDate: "",
  remark: "",
  lines: [{ itemId: "", quantity: "1" }],
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function orderDraftIssues(draft: OrderDraft): OrderDraftIssues {
  const issues: OrderDraftIssues = {
    noLines: draft.lines.length === 0,
    warehouse: draft.warehouseId === "",
    items: {},
    quantities: {},
    date: draft.requestedDate !== "" && !DATE_ONLY.test(draft.requestedDate),
    remark: draft.remark.trim().length > 2000,
  };
  draft.lines.forEach((line, index) => {
    if (!line.itemId) issues.items[index] = true;
    const quantity = Number(line.quantity);
    if (!line.quantity.trim() || !Number.isInteger(quantity) || quantity <= 0) {
      issues.quantities[index] = true;
    }
  });
  return issues;
}

export function orderDraftValid(issues: OrderDraftIssues): boolean {
  return (
    !issues.noLines &&
    !issues.warehouse &&
    !issues.date &&
    !issues.remark &&
    !Object.values(issues.items).some(Boolean) &&
    !Object.values(issues.quantities).some(Boolean)
  );
}

export function orderCreateInput(draft: OrderDraft) {
  return {
    warehouseId: draft.warehouseId,
    requestedDate: draft.requestedDate || undefined,
    remark: draft.remark.trim() || undefined,
    lines: draft.lines.map((line) => ({
      itemId: line.itemId,
      quantity: Number(line.quantity),
    })),
  };
}
