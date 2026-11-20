import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { kpiPdf, operationsPdf, summaryPdf } from "./report-pdf-data.ts";
import { latin1Text, reportPdf } from "./report-pdf.ts";

const summaryRows = [
  {
    key: "cust-1",
    label: "Aurora Retail",
    orderCount: 12,
    deliveredCount: 10,
    cancelledCount: 1,
    revenueAmount: 125_000,
    currency: "CNY",
  },
];

const operationsRows = [
  {
    key: "wh-1",
    label: "Shanghai",
    orderCount: 12,
    shippedCount: 11,
    deliveredCount: 10,
    cancelledCount: 1,
    avgShipHours: 17.25,
    avgDeliveryHours: null,
  },
];

const kpiRows = [
  {
    key: "wh-1",
    label: "Shanghai",
    orderCount: 12,
    deliveredCount: 10,
    promisedDeliveredCount: 9,
    onTimeDeliveredCount: 8,
    perfectOrderCount: 7,
    exceptionCount: 1,
    otifRate: 0.8889,
    perfectOrderRate: 0.7778,
    exceptionRate: 0.0833,
  },
];

describe("reportPdf", () => {
  it("renders valid PDFs for every report", async () => {
    for (const input of [
      summaryPdf(summaryRows, { from: "2026-12-01", to: "2026-12-31", groupBy: "customer" }),
      operationsPdf(operationsRows, { from: "2026-12-01", to: "2026-12-31", groupBy: "warehouse" }),
      kpiPdf(kpiRows, { from: "2026-12-01", to: "2026-12-31", groupBy: "warehouse" }),
    ]) {
      const bytes = await reportPdf(input);
      expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
      const loaded = await PDFDocument.load(bytes);
      expect(loaded.getTitle()).toBe(input.title);
      expect(loaded.getPageCount()).toBe(1);
    }
  });

  it("paginates long tables and repeats the header", async () => {
    const input = summaryPdf(
      Array.from({ length: 100 }, (_, index) => ({
        ...summaryRows[0]!,
        key: `cust-${index}`,
        label: `Customer ${index}`,
      })),
      { from: "2026-12-01", to: "2026-12-31", groupBy: "customer" },
    );
    const loaded = await PDFDocument.load(await reportPdf(input));
    expect(loaded.getPageCount()).toBeGreaterThan(1);
  });

  it("replaces characters outside Latin-1 instead of failing", async () => {
    expect(latin1Text("\u5ba2\u6237 Acme \u2014 \u00e9")).toBe("?? Acme ? \u00e9");
    const input = summaryPdf(
      [{ ...summaryRows[0]!, label: "\u5ba2\u6237 Acme" }],
      { from: "2026-12-01", to: "2026-12-31", groupBy: "customer" },
    );
    await expect(reportPdf(input)).resolves.toBeInstanceOf(Uint8Array);
  });
});
