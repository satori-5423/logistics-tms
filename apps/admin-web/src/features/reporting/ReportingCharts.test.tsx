import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { ReportingSummaryRow } from "@logistics/contracts";
import type { ReportingGroupByValue } from "./report.ts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key}:${Object.values(values).join(",")}` : key,
    i18n: { language: "en" },
  }),
}));

import ReportingCharts from "./ReportingCharts.tsx";

const rows: ReportingSummaryRow[] = [
  {
    key: "c1",
    label: "Acme",
    orderCount: 12,
    deliveredCount: 10,
    cancelledCount: 1,
    revenueAmount: 125000,
    currency: "CNY",
  },
  {
    key: "c2",
    label: "Beta",
    orderCount: 3,
    deliveredCount: 3,
    cancelledCount: 0,
    revenueAmount: 5000,
    currency: "CNY",
  },
];

function render(data: ReportingSummaryRow[], groupBy: ReportingGroupByValue = "customer"): string {
  return renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { theme },
      createElement(ReportingCharts, { rows: data, groupBy }),
    ),
  );
}

describe("ReportingCharts", () => {
  it("renders summary titles and both charts with group values", () => {
    const html = render(rows);
    expect(html).toContain("reporting.chartsTitle");
    expect(html).toContain("reporting.chartsHint");
    expect(html).toContain("reporting.chartBarTitle");
    expect(html).toContain("reporting.chartPieTitle");
    expect(html).toContain("reporting.chartMetricAria");
    expect(html).toContain("reporting.chartBarAria");
    expect(html).toContain("reporting.chartPieAria");
    expect(html).toContain('data-chart="bar"');
    expect(html).toContain('data-chart="pie"');
    expect(html).toContain("Acme");
    expect(html).toContain("Beta");
    expect(html).toContain('data-value="12"');
    expect(html).toContain('data-value="3"');
  });

  it("uses the chart components' empty state when there are no rows", () => {
    const html = render([]);
    expect(html).toContain("common.empty");
    expect(html).not.toContain('data-chart="bar"');
    expect(html).not.toContain('data-chart="pie"');
    expect(html).toContain("reporting.chartBarAria");
    expect(html).toContain("reporting.chartPieAria");
  });

  it("updates chart data and labels when filters or grouping change", () => {
    const changed: ReportingSummaryRow[] = [
      {
        key: "2026-12-15",
        label: "2026-12-15",
        orderCount: 7,
        deliveredCount: 6,
        cancelledCount: 0,
        revenueAmount: 9900,
        currency: "USD",
      },
    ];
    const html = render(changed, "day");
    expect(html).toContain("2026-12-15");
    expect(html).not.toContain("Acme");
    expect(html).toContain('data-value="7"');
    expect(html).toContain("reporting.groupDay");
  });
});
