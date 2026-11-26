import { describe, expect, it } from "vitest";
import type { OrderDraft } from "./order-form.ts";
import { sourcingRequest, summarizeShortages } from "./sourcing.ts";

function draft(lines: OrderDraft["lines"]): OrderDraft {
  return { warehouseId: "", requestedDate: "", remark: "", lines };
}

describe("sourcingRequest", () => {
  it("returns null without a complete line", () => {
    expect(sourcingRequest(draft([{ itemId: "", quantity: "2" }]))).toBeNull();
    expect(sourcingRequest(draft([{ itemId: "item", quantity: "0" }]))).toBeNull();
  });

  it("keeps only complete lines", () => {
    expect(
      sourcingRequest(
        draft([
          { itemId: "item-1", quantity: "2" },
          { itemId: "", quantity: "3" },
          { itemId: "item-2", quantity: "1.5" },
        ]),
      ),
    ).toEqual({ lines: [{ itemId: "item-1", quantity: 2 }] });
  });
});

describe("summarizeShortages", () => {
  it("counts missing units and affected items", () => {
    expect(
      summarizeShortages([
        { itemId: "a", requested: 5, available: 2 },
        { itemId: "b", requested: 3, available: 3 },
        { itemId: "c", requested: 4, available: 0 },
      ]),
    ).toEqual({ items: 2, units: 7 });
  });

  it("returns zeros when everything is available", () => {
    expect(summarizeShortages([{ itemId: "a", requested: 1, available: 1 }])).toEqual({
      items: 0,
      units: 0,
    });
  });
});
