import { describe, expect, it } from "vitest";
import type { Order } from "@logistics/contracts";
import {
  buildDisposeInput,
  buildReturnDraft,
  buildReturnInput,
  canDisposeReturn,
  defaultDispositions,
  defaultReturnNo,
  parseReturnQuantity,
} from "./returns.ts";

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: "o1",
    reference: "ORD-2026-000001",
    customerId: "c1",
    customerName: "ACME",
    warehouseId: "w1",
    warehouseName: "Main DC",
    status: "DELIVERED",
    requestedDate: null,
    remark: null,
    lineCount: 2,
    waybillNo: null,
    lines: [
      {
        id: "l1",
        itemId: "i1",
        itemName: "Widget",
        quantity: 5,
        batch: "B1",
        expiryDate: "2026-12-31",
      },
      {
        id: "l2",
        itemId: "i2",
        itemName: "Gadget",
        quantity: 2,
        batch: null,
        expiryDate: null,
      },
    ],
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("return draft", () => {
  it("defaults the return number to RET-<reference>", () => {
    expect(defaultReturnNo("ORD-2026-000001")).toBe("RET-ORD-2026-000001");
  });

  it("prefills every order line with its full quantity", () => {
    expect(buildReturnDraft(order())).toEqual([
      { itemId: "i1", itemName: "Widget", batch: "B1", expiryDate: "2026-12-31", maxQuantity: 5, quantity: "5" },
      { itemId: "i2", itemName: "Gadget", batch: null, expiryDate: null, maxQuantity: 2, quantity: "2" },
    ]);
  });

  it("builds the create payload from the order and the edited quantities", () => {
    const draft = buildReturnDraft(order());
    draft[0]!.quantity = "3";
    expect(
      buildReturnInput({ order: order(), returnNo: " RET-1 ", draft }),
    ).toEqual({
      returnNo: "RET-1",
      customerId: "c1",
      originalOrderNo: "ORD-2026-000001",
      warehouseId: "w1",
      lines: [
        { itemId: "i1", quantity: 3, batch: "B1", expiryDate: "2026-12-31" },
        { itemId: "i2", quantity: 2 },
      ],
    });
  });

  it("rejects empty return numbers and invalid quantities", () => {
    const draft = buildReturnDraft(order());
    expect(buildReturnInput({ order: order(), returnNo: " ", draft })).toBeNull();
    draft[0]!.quantity = "0";
    expect(buildReturnInput({ order: order(), returnNo: "RET-1", draft })).toBeNull();
    draft[0]!.quantity = "6";
    expect(buildReturnInput({ order: order(), returnNo: "RET-1", draft })).toBeNull();
    draft[0]!.quantity = "1.5";
    expect(buildReturnInput({ order: order(), returnNo: "RET-1", draft })).toBeNull();
  });
});

describe("return quantities", () => {
  it("accepts whole numbers within the ordered quantity", () => {
    expect(parseReturnQuantity("1", 5)).toBe(1);
    expect(parseReturnQuantity("5", 5)).toBe(5);
    expect(parseReturnQuantity(" 2 ", 5)).toBe(2);
  });

  it("rejects zero, negatives, decimals and over-quantities", () => {
    expect(parseReturnQuantity("0", 5)).toBeNull();
    expect(parseReturnQuantity("-1", 5)).toBeNull();
    expect(parseReturnQuantity("1.5", 5)).toBeNull();
    expect(parseReturnQuantity("6", 5)).toBeNull();
    expect(parseReturnQuantity("", 5)).toBeNull();
  });
});

describe("return disposal", () => {
  const lines = [{ id: "r1" }, { id: "r2" }];

  it("only disposes received returns", () => {
    expect(canDisposeReturn("RECEIVED")).toBe(true);
    expect(canDisposeReturn("DISPOSED")).toBe(false);
  });

  it("defaults every line to GOOD", () => {
    expect(defaultDispositions(lines)).toEqual({ r1: "GOOD", r2: "GOOD" });
  });

  it("builds a dispose payload only when every line has a disposition", () => {
    const decisions = { r1: "GOOD", r2: "SCRAP" } as const;
    expect(buildDisposeInput(lines, decisions)).toEqual({
      lines: [
        { lineId: "r1", disposition: "GOOD" },
        { lineId: "r2", disposition: "SCRAP" },
      ],
    });
    expect(buildDisposeInput(lines, { r1: "GOOD" } as never)).toBeNull();
    expect(buildDisposeInput([], {})).toBeNull();
  });
});
