import { describe, expect, it } from "vitest";
import {
  EMPTY_ORDER_DRAFT,
  canEditOrder,
  canReorder,
  canSubmitOrder,
  orderCreateInput,
  orderDraftIssues,
  orderDraftUpdateInput,
  orderDraftValid,
  orderPreviewInput,
  orderToDraft,
  type OrderDraft,
} from "./order-form.ts";

function draft(overrides: Partial<OrderDraft> = {}): OrderDraft {
  return {
    warehouseId: "11111111-2222-3333-4444-555555555555",
    requestedDate: "2026-12-20",
    remark: "Call before delivery",
    lines: [{ itemId: "22222222-3333-4444-5555-666666666666", quantity: "3" }],
    ...overrides,
  };
}

describe("orderDraftIssues", () => {
  it("flags an empty draft", () => {
    const issues = orderDraftIssues(EMPTY_ORDER_DRAFT);
    expect(issues.warehouse).toBe(true);
    expect(issues.items).toEqual({ 0: true });
    expect(issues.quantities).toEqual({});
    expect(orderDraftValid(issues)).toBe(false);
  });

  it("requires positive integer quantities", () => {
    for (const quantity of ["", "0", "-1", "1.5", "abc"]) {
      const issues = orderDraftIssues(draft({ lines: [{ itemId: "item", quantity }] }));
      expect(issues.quantities[0]).toBe(true);
    }
  });

  it("validates the optional date and remark length", () => {
    expect(orderDraftIssues(draft({ requestedDate: "20/12/2026" })).date).toBe(true);
    expect(orderDraftIssues(draft({ requestedDate: "" })).date).toBe(false);
    expect(orderDraftIssues(draft({ remark: "a".repeat(2001) })).remark).toBe(true);
    expect(orderDraftIssues(draft({ remark: "a".repeat(2000) })).remark).toBe(false);
  });

  it("accepts a complete draft", () => {
    const issues = orderDraftIssues(draft());
    expect(orderDraftValid(issues)).toBe(true);
  });
});

describe("orderCreateInput", () => {
  it("trims optional fields and converts quantities", () => {
    expect(orderCreateInput(draft())).toEqual({
      warehouseId: "11111111-2222-3333-4444-555555555555",
      requestedDate: "2026-12-20",
      remark: "Call before delivery",
      lines: [{ itemId: "22222222-3333-4444-5555-666666666666", quantity: 3 }],
    });
  });

  it("omits blank optional values", () => {
    expect(orderCreateInput(draft({ requestedDate: "", remark: "   " }))).toMatchObject({
      requestedDate: undefined,
      remark: undefined,
    });
  });
});

describe("draft editing helpers", () => {
  it("maps an order back into an editable draft", () => {
    const order = {
      warehouseId: "warehouse-1",
      requestedDate: "2026-12-20",
      remark: "Call first",
      lines: [{ itemId: "item-1", quantity: 2 }],
    };
    expect(orderToDraft(order)).toEqual({
      warehouseId: "warehouse-1",
      requestedDate: "2026-12-20",
      remark: "Call first",
      lines: [{ itemId: "item-1", quantity: "2" }],
    });
  });

  it("clears optional fields with null on draft updates", () => {
    const form = orderToDraft({
      warehouseId: "warehouse-1",
      requestedDate: null,
      remark: null,
      lines: [{ itemId: "item-1", quantity: 1 }],
    });
    expect(orderDraftUpdateInput(form)).toMatchObject({
      requestedDate: null,
      remark: null,
    });
  });

  it("allows editing and submitting only drafts", () => {
    expect(canEditOrder("DRAFT")).toBe(true);
    expect(canEditOrder("PENDING_APPROVAL")).toBe(false);
    expect(canSubmitOrder("DRAFT")).toBe(true);
    expect(canSubmitOrder("CREATED")).toBe(false);
  });

  it("disables reorder for drafts and orders awaiting approval", () => {
    expect(canReorder("DRAFT")).toBe(false);
    expect(canReorder("PENDING_APPROVAL")).toBe(false);
    expect(canReorder("CREATED")).toBe(true);
  });
});

describe("orderPreviewInput", () => {
  it("returns null until a warehouse and one complete line exist", () => {
    expect(orderPreviewInput(EMPTY_ORDER_DRAFT)).toBeNull();
    expect(orderPreviewInput(draft({ warehouseId: "" }))).toBeNull();
    expect(orderPreviewInput(draft({ lines: [{ itemId: "", quantity: "2" }] }))).toBeNull();
    expect(orderPreviewInput(draft({ lines: [{ itemId: "item-1", quantity: "0" }] }))).toBeNull();
  });

  it("previews only complete lines", () => {
    const preview = orderPreviewInput(
      draft({
        lines: [
          { itemId: "item-1", quantity: "2" },
          { itemId: "", quantity: "3" },
          { itemId: "item-2", quantity: "1.5" },
        ],
      }),
    );
    expect(preview).toEqual({
      warehouseId: "11111111-2222-3333-4444-555555555555",
      lines: [{ itemId: "item-1", quantity: 2 }],
    });
  });
});
