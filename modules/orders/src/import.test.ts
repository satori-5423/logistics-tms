import { describe, expect, it } from "vitest";
import { resolveColumns, toCreateOrderInput } from "./import.ts";

const customerId = "11111111-1111-4111-8111-111111111111";
const warehouseId = "22222222-2222-4222-8222-222222222222";
const itemId = "33333333-3333-4333-8333-333333333333";

describe("resolveColumns", () => {
  it("matches names case-insensitively and ignores unknown columns", () => {
    const columns = resolveColumns(["CustomerID", "warehouseid", "ITEMID", "quantity", "notes"]);
    expect(columns.get("customerId")).toBe(0);
    expect(columns.get("warehouseId")).toBe(1);
    expect(columns.get("itemId")).toBe(2);
    expect(columns.get("quantity")).toBe(3);
  });

  it("reports missing required columns", () => {
    expect(() => resolveColumns(["customerId", "itemId", "quantity"])).toThrow(
      "missing required columns: warehouseId",
    );
  });

  it("rejects duplicate columns", () => {
    expect(() =>
      resolveColumns(["customerId", "warehouseId", "itemId", "quantity", "Quantity"]),
    ).toThrow("duplicate column: quantity");
  });
});

describe("toCreateOrderInput", () => {
  const columns = resolveColumns(["customerId", "warehouseId", "itemId", "quantity", "batch", "remark"]);

  it("builds a single-line order input", () => {
    const result = toCreateOrderInput(
      {
        line: 2,
        values: [customerId, warehouseId, itemId, "7", "BATCH-1", "handle with care"],
      },
      columns,
    );
    expect(result).toEqual({
      ok: true,
      input: {
        customerId,
        warehouseId,
        remark: "handle with care",
        lines: [{ itemId, quantity: 7, batch: "BATCH-1" }],
      },
    });
  });

  it("surfaces schema issues for a missing quantity", () => {
    const result = toCreateOrderInput(
      { line: 2, values: [customerId, warehouseId, itemId, "", "", ""] },
      columns,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ path: "lines.0.quantity" }),
      );
    }
  });

  it("rejects a non-integer quantity", () => {
    const result = toCreateOrderInput(
      { line: 2, values: [customerId, warehouseId, itemId, "1.5", "", ""] },
      columns,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.path === "lines.0.quantity")).toBe(true);
    }
  });
});
