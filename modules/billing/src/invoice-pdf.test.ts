import { randomUUID } from "node:crypto";
import type { InvoiceDetail, StatementLine } from "@logistics/contracts";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { invoicePdf, latin1Text } from "./invoice-pdf.ts";

function line(index: number): StatementLine {
  return {
    id: randomUUID(),
    statementId: randomUUID(),
    chargeId: randomUUID(),
    orderId: randomUUID(),
    waybillNo: `WB-${String(index).padStart(5, "0")}`,
    description: `Freight charge ${index}`,
    amount: { amount: 1000 + index, currency: "CNY" },
    chargeCreatedAt: "2026-11-10T12:00:00.000Z",
  };
}

function invoice(lines: StatementLine[] = [line(1)]): InvoiceDetail {
  return {
    id: randomUUID(),
    statementId: randomUUID(),
    statementNo: "ST-2026-000001",
    invoiceNo: "INV-2026-000001",
    customerId: randomUUID(),
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    status: "ISSUED",
    totalAmount: {
      amount: lines.reduce((sum, item) => sum + item.amount.amount, 0),
      currency: "CNY",
    },
    taxAmount: { amount: 130, currency: "CNY" },
    taxRateId: "tax-1",
    taxRateName: "VAT 13%",
    issuedAt: "2026-12-01T10:00:00.000Z",
    lines,
  };
}

describe("invoicePdf", () => {
  it("renders a valid PDF with header metadata", async () => {
    const bytes = await invoicePdf(invoice(), "Acme Logistics");
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
    expect(loaded.getTitle()).toBe("Invoice INV-2026-000001");
  });

  it("paginates long line lists", async () => {
    const lines = Array.from({ length: 80 }, (_, index) => line(index + 1));
    const loaded = await PDFDocument.load(await invoicePdf(invoice(lines), "Acme"));
    expect(loaded.getPageCount()).toBeGreaterThan(1);
  });

  it("replaces characters outside Latin-1", async () => {
    expect(latin1Text("\u53d1\u7968 Acme \u2014 \u00e9")).toBe("?? Acme ? \u00e9");
    await expect(invoicePdf(invoice(), "\u5ba2\u6237 Acme")).resolves.toBeInstanceOf(Uint8Array);
  });
});
