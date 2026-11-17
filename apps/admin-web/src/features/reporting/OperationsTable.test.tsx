import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { ReportingOperationsRow } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { value?: string }) => (values?.value ? `${key}:${values.value}` : key),
    i18n: { language: "en" },
  }),
}));

import OperationsTable from "./OperationsTable.tsx";

const rows: ReportingOperationsRow[] = [
  {
    key: "wh-1",
    label: "Shanghai",
    orderCount: 12,
    shippedCount: 9,
    deliveredCount: 8,
    cancelledCount: 1,
    avgShipHours: 12.34,
    avgDeliveryHours: null,
  },
];

describe("OperationsTable", () => {
  it("renders operations metrics and formats nullable hours", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(OperationsTable, { rows, groupBy: "warehouse" }),
      ),
    );
    expect(html).toContain("reporting.groupWarehouse");
    expect(html).toContain("reporting.shippedCount");
    expect(html).toContain("Shanghai");
    expect(html).toContain("reporting.hours:12.3");
  });
});
