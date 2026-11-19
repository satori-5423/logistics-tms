import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { ReportingKpiRow } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

import KpiTable from "./KpiTable.tsx";

const rows: ReportingKpiRow[] = [
  {
    key: "wh-1",
    label: "Shanghai",
    orderCount: 20,
    deliveredCount: 18,
    promisedDeliveredCount: 15,
    onTimeDeliveredCount: 13,
    perfectOrderCount: 12,
    exceptionCount: 2,
    otifRate: 0.8667,
    perfectOrderRate: 0.8,
    exceptionRate: 0.1,
  },
  {
    key: "wh-2",
    label: "Tokyo",
    orderCount: 3,
    deliveredCount: 2,
    promisedDeliveredCount: 0,
    onTimeDeliveredCount: 0,
    perfectOrderCount: 0,
    exceptionCount: 0,
    otifRate: null,
    perfectOrderRate: null,
    exceptionRate: 0,
  },
];

describe("KpiTable", () => {
  it("renders OTIF metrics and the no-promise placeholder", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(KpiTable, { rows, groupBy: "warehouse" }),
      ),
    );
    expect(html).toContain("reporting.kpiOtif");
    expect(html).toContain("reporting.kpiPerfectOrders");
    expect(html).toContain("reporting.kpiPerfectOrderRate");
    expect(html).toContain("reporting.kpiExceptions");
    expect(html).toContain("reporting.kpiExceptionRate");
    expect(html).toContain("86.7%");
    expect(html).toContain("80%");
    expect(html).toContain("10%");
    expect(html).toContain("Tokyo");
    expect(html).toContain(">-<");
  });
});
