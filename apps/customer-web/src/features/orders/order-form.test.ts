import { describe, expect, it } from "vitest";
import {
  EMPTY_ORDER_DRAFT,
  orderCreateInput,
  orderDraftIssues,
  orderDraftValid,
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
