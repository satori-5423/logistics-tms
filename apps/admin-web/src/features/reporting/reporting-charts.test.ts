import { describe, expect, it } from "vitest";
import type { ReportingSummaryRow } from "@logistics/contracts";
import { summaryChartPoints } from "./reporting-charts.ts";

function row(overrides: Partial<ReportingSummaryRow>): ReportingSummaryRow {
  return {
    key: "c1",
    label: "Acme",
    orderCount: 12,
    deliveredCount: 10,
    cancelledCount: 1,
    revenueAmount: 125000,
    currency: "CNY",
    ...overrides,
  };
}

describe("summaryChartPoints", () => {
  it("uses order counts or revenue for the selected metric", () => {
    const rows = [
      row({}),
      row({ key: "c2", label: "Beta", orderCount: 3, revenueAmount: 5000 }),
    ];
    expect(summaryChartPoints(rows, "orders", "customer", "Not shipped")).toEqual([
      { label: "Acme", value: 12 },
      { label: "Beta", value: 3 },
    ]);
    expect(summaryChartPoints(rows, "revenue", "customer", "Not shipped")).toEqual([
      { label: "Acme", value: 125000 },
      { label: "Beta", value: 5000 },
    ]);
  });

  it("disambiguates duplicate labels split across currencies", () => {
    const points = summaryChartPoints(
      [
        row({ currency: "CNY" }),
        row({ currency: "USD", revenueAmount: 9900 }),
      ],
      "revenue",
      "customer",
      "Not shipped",
    );
    expect(points.map((point) => point.label)).toEqual(["Acme (CNY)", "Acme (USD)"]);
  });

  it("localizes the unrouted route label", () => {
    const points = summaryChartPoints(
      [row({ key: "? -> ?", label: "? -> ?", orderCount: 4 })],
      "orders",
      "route",
      "Not shipped",
    );
    expect(points[0]).toEqual({ label: "Not shipped", value: 4 });
  });

  it("returns no points for empty rows", () => {
    expect(summaryChartPoints([], "orders", "day", "Not shipped")).toEqual([]);
  });
});
