import { describe, expect, it } from "vitest";
import { invoiceFileName, periodLabel, statementFileName } from "./labels.ts";

describe("billing labels", () => {
  it("formats a statement period with the active locale", () => {
    expect(periodLabel("2026-01-01", "2026-01-31", "en")).toBe("Jan 1, 2026 - Jan 31, 2026");
    expect(periodLabel("2026-01-01", "2026-01-31", "ja")).toBe("2026/01/01 - 2026/01/31");
  });

  it("builds stable CSV file names", () => {
    expect(invoiceFileName({ invoiceNo: "INV-2026-0001" })).toBe("invoice-INV-2026-0001.csv");
    expect(statementFileName({ periodStart: "2026-01-01", periodEnd: "2026-01-31" })).toBe(
      "statement-2026-01-01-2026-01-31.csv",
    );
  });
});
