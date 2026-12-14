import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { ReportingDefinitionRun } from "@logistics/api-client";
import type { ReportingDefinition } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { value?: string }) =>
      values?.value ? `${key}:${values.value}` : key,
    i18n: { language: "en" },
  }),
}));

import ReportResultTable from "./ReportResultTable.tsx";

function definition(source: ReportingDefinition["source"], groupBy: ReportingDefinition["groupBy"]): ReportingDefinition {
  return {
    id: "d1",
    name: `Report ${source}`,
    description: null,
    source,
    groupBy,
    createdBy: "u1",
    createdAt: "2026-12-15T00:00:00.000Z",
    updatedAt: "2026-12-15T00:00:00.000Z",
  };
}

function render(result: ReportingDefinitionRun): string {
  return renderToStaticMarkup(
    createElement(ThemeProvider, { theme }, createElement(ReportResultTable, { result })),
  );
}

describe("ReportResultTable", () => {
  it("renders summary rows", () => {
    const html = render({
      definition: definition("summary", "customer"),
      report: {
        from: "2026-12-01",
        to: "2026-12-31",
        groupBy: "customer",
        rows: [
          {
            key: "c1",
            label: "Acme",
            orderCount: 12,
            deliveredCount: 10,
            cancelledCount: 1,
            revenueAmount: 123456,
            currency: "CNY",
          },
        ],
      },
    });
    expect(html).toContain("Report summary");
    expect(html).toContain("2026-12-01 - 2026-12-31");
    expect(html).toContain("Acme");
    expect(html).toContain(">12<");
    expect(html).toContain("CNY");
  });

  it("renders operations rows with hours", () => {
    const html = render({
      definition: definition("operations", "warehouse"),
      report: {
        from: "2026-12-01",
        to: "2026-12-31",
        groupBy: "warehouse",
        rows: [
          {
            key: "wh1",
            label: "Shanghai",
            orderCount: 5,
            shippedCount: 4,
            deliveredCount: 3,
            cancelledCount: 0,
            avgShipHours: 12.34,
            avgDeliveryHours: null,
          },
        ],
      },
    });
    expect(html).toContain("Shanghai");
    expect(html).toContain("reporting.shippedCount");
    expect(html).toContain("reporting.hours:12.3");
  });

  it("renders kpi rows with rates", () => {
    const html = render({
      definition: definition("kpi", "day"),
      report: {
        from: "2026-12-01",
        to: "2026-12-31",
        groupBy: "day",
        rows: [
          {
            key: "2026-12-15",
            label: "2026-12-15",
            orderCount: 8,
            deliveredCount: 7,
            promisedDeliveredCount: 7,
            onTimeDeliveredCount: 6,
            perfectOrderCount: 5,
            exceptionCount: 1,
            otifRate: 0.857,
            perfectOrderRate: 0.625,
            exceptionRate: 0.125,
          },
        ],
      },
    });
    expect(html).toContain("2026-12-15");
    expect(html).toContain("85.7%");
    expect(html).toContain("reporting.kpiOtif");
  });

  it("shows an empty state when the report returns no rows", () => {
    const html = render({
      definition: definition("summary", "customer"),
      report: { from: "2026-12-01", to: "2026-12-31", groupBy: "customer", rows: [] },
    });
    expect(html).toContain("reporting.definitionResultEmpty");
    expect(html).not.toContain("<table");
  });
});
