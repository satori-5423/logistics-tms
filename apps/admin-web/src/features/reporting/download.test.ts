import { describe, expect, it } from "vitest";
import { reportingCsvFilename, reportingPdfFilename } from "./download.ts";

describe("reportingCsvFilename", () => {
  it("includes the view and date range", () => {
    expect(reportingCsvFilename("summary", "2026-12-01", "2026-12-11")).toBe(
      "report-summary-2026-12-01-2026-12-11.csv",
    );
    expect(reportingCsvFilename("operations", "2026-12-01", "2026-12-11")).toBe(
      "report-operations-2026-12-01-2026-12-11.csv",
    );
  });
});

describe("reportingPdfFilename", () => {
  it("includes the view and date range", () => {
    expect(reportingPdfFilename("summary", "2026-12-01", "2026-12-11")).toBe(
      "report-summary-2026-12-01-2026-12-11.pdf",
    );
    expect(reportingPdfFilename("kpi", "2026-12-01", "2026-12-11")).toBe(
      "report-kpi-2026-12-01-2026-12-11.pdf",
    );
  });
});
