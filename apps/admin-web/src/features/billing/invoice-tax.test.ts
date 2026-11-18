import { describe, expect, it } from "vitest";
import type { InvoiceDetail } from "@logistics/contracts";
import { invoiceTaxAmount } from "./invoice-tax.ts";

function invoice(overrides: Partial<InvoiceDetail> = {}): InvoiceDetail {
  return {
    totalAmount: { amount: 125000, currency: "CNY" },
    ...overrides,
  } as InvoiceDetail;
}

describe("invoiceTaxAmount", () => {
  it("returns the provided tax amount", () => {
    expect(invoiceTaxAmount(invoice({ taxAmount: { amount: 12500, currency: "CNY" } }))).toEqual({
      amount: 12500,
      currency: "CNY",
    });
  });

  it("falls back to zero in the invoice currency", () => {
    expect(invoiceTaxAmount(invoice())).toEqual({ amount: 0, currency: "CNY" });
  });
});
