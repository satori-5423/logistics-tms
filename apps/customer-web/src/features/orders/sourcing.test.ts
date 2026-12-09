import { describe, expect, it } from "vitest";
import type { OrderDraft } from "./order-form.ts";
import { sourcingRequest } from "./sourcing.ts";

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
