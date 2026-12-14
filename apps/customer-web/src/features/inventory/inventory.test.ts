import { describe, expect, it } from "vitest";
import { displayBatch, displayItemName, shortId } from "./inventory.ts";

describe("inventory display helpers", () => {
  it("falls back to the item id when the name is missing", () => {
    expect(displayItemName({ itemId: "item-1", itemName: "Steel coil" })).toBe("Steel coil");
    expect(displayItemName({ itemId: "item-1", itemName: null })).toBe("item-1");
    expect(displayItemName({ itemId: "item-1", itemName: "   " })).toBe("item-1");
  });

  it("shows a dash for an empty batch", () => {
    expect(displayBatch("B-2026-01")).toBe("B-2026-01");
    expect(displayBatch("")).toBe("-");
    expect(displayBatch("  ")).toBe("-");
    expect(displayBatch(null)).toBe("-");
    expect(displayBatch(undefined)).toBe("-");
  });

  it("shortens long ids and keeps short ones", () => {
    expect(shortId("warehouse-1")).toBe("warehouse-1");
    expect(shortId("11111111-2222-3333-4444-555555555555")).toBe("11111111-222...");
  });
});
