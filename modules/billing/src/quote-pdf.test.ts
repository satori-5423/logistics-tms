import type { FreightQuote } from "@logistics/contracts";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { quotePdf } from "./quote-pdf.ts";

const QUOTE: FreightQuote = {
  rateCardId: "card-1",
  rateRuleId: "rule-1",
  basis: "WEIGHT",
  billableQuantity: 2.5,
  unitPrice: { amount: 1000, currency: "CNY" },
  computedAmount: { amount: 2500, currency: "CNY" },
  minimumApplied: false,
  amount: { amount: 2500, currency: "CNY" },
};

describe("quotePdf", () => {
  it("renders a valid A4 quote PDF", async () => {
    const bytes = await quotePdf({
      quote: QUOTE,
      customerName: "Acme Logistics",
      generatedAt: "2026-12-10T10:00:00.000Z",
      validUntil: "2026-12-17",
    });
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(1);
    expect(loaded.getTitle()).toBe("Freight quote");
    expect(loaded.getSubject()).toBe("Quote for Acme Logistics");
  });

  it("handles non-Latin-1 customer names", async () => {
    const loaded = await PDFDocument.load(
      await quotePdf({
        quote: QUOTE,
        customerName: "\u5ba2\u6237 Acme",
        generatedAt: "2026-12-10T10:00:00.000Z",
        validUntil: "2026-12-17",
      }),
    );
    expect(loaded.getSubject()).toBe("Quote for ?? Acme");
  });
});
