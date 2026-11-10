import { describe, expect, it } from "vitest";
import { INVOICE_COLUMN_ORDER } from "./invoice-layout.ts";

describe("INVOICE_COLUMN_ORDER", () => {
  it("keeps the actions column first for narrow screens", () => {
    expect(INVOICE_COLUMN_ORDER[0]).toBe("actions");
  });

  it("lists each invoice column exactly once", () => {
    expect(new Set(INVOICE_COLUMN_ORDER).size).toBe(INVOICE_COLUMN_ORDER.length);
    expect(INVOICE_COLUMN_ORDER).toContain("invoiceNo");
    expect(INVOICE_COLUMN_ORDER).toContain("totalAmount");
  });
});
