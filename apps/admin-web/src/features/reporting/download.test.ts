import { describe, expect, it } from "vitest";
import { reportingCsvFilename } from "./download.ts";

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
