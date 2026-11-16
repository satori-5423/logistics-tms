import { describe, expect, it } from "vitest";
import { cadenceWindow } from "./statement-schedule.ts";

describe("cadenceWindow", () => {
  it("covers the previous week for a weekly run", () => {
    expect(cadenceWindow("WEEKLY", "2026-12-07")).toEqual({
      periodStart: "2026-11-30",
      periodEnd: "2026-12-06",
      nextRunOn: "2026-12-14",
    });
  });

  it("covers the previous calendar month for a monthly run", () => {
    expect(cadenceWindow("MONTHLY", "2026-12-01")).toEqual({
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      nextRunOn: "2027-01-01",
    });
  });

  it("rolls over the year", () => {
    expect(cadenceWindow("MONTHLY", "2026-01-01")).toEqual({
      periodStart: "2025-12-01",
      periodEnd: "2025-12-31",
      nextRunOn: "2026-02-01",
    });
    expect(cadenceWindow("WEEKLY", "2026-01-02")).toEqual({
      periodStart: "2025-12-26",
      periodEnd: "2026-01-01",
      nextRunOn: "2026-01-09",
    });
  });

  it("clamps month-end runs to the next month's last day", () => {
    expect(cadenceWindow("MONTHLY", "2026-01-31")).toEqual({
      periodStart: "2025-12-01",
      periodEnd: "2025-12-31",
      nextRunOn: "2026-02-28",
    });
  });
});
