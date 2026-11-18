import { describe, expect, it } from "vitest";
import { invoiceCsvFilename, invoicePdfFilename, statementCsvFilename } from "./filename.ts";

describe("statementCsvFilename", () => {
  it("uses the business statement number", () => {
    expect(statementCsvFilename("ST-2026-000001")).toBe("ST-2026-000001.csv");
  });
});

describe("invoiceCsvFilename", () => {
  it("uses the business invoice number without an extra prefix", () => {
    expect(invoiceCsvFilename("INV-2026-000001")).toBe("INV-2026-000001.csv");
  });
});

describe("invoicePdfFilename", () => {
  it("uses the business invoice number", () => {
    expect(invoicePdfFilename("INV-2026-000001")).toBe("INV-2026-000001.pdf");
  });
});
