import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { ReportingDefinition } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import ReportDefinitionsTable from "./ReportDefinitionsTable.tsx";

const rows: ReportingDefinition[] = [
  {
    id: "d1",
    name: "Daily operations",
    description: "Warehouse throughput",
    source: "operations",
    groupBy: "warehouse",
    createdBy: "u1",
    createdAt: "2026-12-15T00:00:00.000Z",
    updatedAt: "2026-12-15T00:00:00.000Z",
  },
];

function render(canWrite: boolean): string {
  return renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { theme },
      createElement(ReportDefinitionsTable, {
        rows,
        canWrite,
        onEdit: () => undefined,
        onDelete: () => undefined,
      }),
    ),
  );
}

describe("ReportDefinitionsTable", () => {
  it("renders name, description, source and groupBy", () => {
    const html = render(true);
    expect(html).toContain("Daily operations");
    expect(html).toContain("Warehouse throughput");
    expect(html).toContain("reporting.definitionSource.operations");
    expect(html).toContain("reporting.groupWarehouse");
  });

  it("hides edit and delete actions for read-only users", () => {
    const writable = render(true);
    expect(writable).toContain("reporting.editDefinition");
    expect(writable).toContain("reporting.deleteDefinition");

    const readOnly = render(false);
    expect(readOnly).not.toContain("reporting.editDefinition");
    expect(readOnly).not.toContain("reporting.deleteDefinition");
  });
});
