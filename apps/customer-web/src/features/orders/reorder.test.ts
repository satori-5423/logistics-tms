import { describe, expect, it } from "vitest";
import type { Order } from "@logistics/contracts";
import { reorderInput } from "./reorder.ts";

const order: Pick<Order, "warehouseId" | "lines"> = {
  warehouseId: "11111111-2222-3333-4444-555555555555",
  lines: [
    {
      id: "22222222-3333-4444-5555-666666666666",
      itemId: "33333333-4444-5555-6666-777777777777",
      itemName: "Pallet",
      quantity: 4,
      batch: "B-1",
      expiryDate: "2027-01-01",
    },
  ],
};

describe("reorderInput", () => {
  it("keeps the warehouse and line quantities", () => {
    expect(reorderInput(order, "Reorder of ORD-2026-000001")).toEqual({
      warehouseId: "11111111-2222-3333-4444-555555555555",
      remark: "Reorder of ORD-2026-000001",
      lines: [{ itemId: "33333333-4444-5555-6666-777777777777", quantity: 4 }],
    });
  });

  it("does not carry the requested date or batch metadata", () => {
    const input = reorderInput(order, "remark");
    expect(input).not.toHaveProperty("requestedDate");
    expect(input.lines[0]).not.toHaveProperty("batch");
    expect(input.lines[0]).not.toHaveProperty("expiryDate");
  });
});
