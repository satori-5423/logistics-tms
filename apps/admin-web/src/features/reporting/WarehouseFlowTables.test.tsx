import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { WarehouseDwellRow, WarehouseFlowRow } from "@logistics/api-client";
import type { Warehouse } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

import WarehouseFlowTables from "./WarehouseFlowTables.tsx";

const rows: WarehouseFlowRow[] = [
  {
    date: "2026-12-01",
    warehouseId: "wh-1",
    inboundQuantity: 10,
    outboundQuantity: 4,
    netQuantity: 6,
  },
];
const dwell: WarehouseDwellRow[] = [{ warehouseId: "wh-1", units: 12, averageDays: 2.345 }];
const warehouses = [{ id: "wh-1", name: "Shanghai" } as Warehouse];

describe("WarehouseFlowTables", () => {
  it("renders flow totals, dwell units and two-decimal averages", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(WarehouseFlowTables, { rows, dwell, warehouses }),
      ),
    );
    expect(html).toContain("reporting.warehouseFlowTable");
    expect(html).toContain("reporting.warehouseDwellTable");
    expect(html).toContain("reporting.total");
    expect(html).toContain("Shanghai");
    expect(html).toContain("2.35");
  });
});
