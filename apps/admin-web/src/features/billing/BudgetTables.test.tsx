import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { BudgetRecord, BudgetVarianceRecordRow } from "./budgets.ts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

import BudgetsTable from "./BudgetsTable.tsx";
import BudgetVarianceTable from "./BudgetVarianceTable.tsx";

const budget: BudgetRecord = {
  id: "budget-1",
  periodFrom: "2026-12-01",
  periodTo: "2026-12-31",
  currency: "CNY",
  amount: 123456,
  note: "December budget",
  createdAt: "2026-12-01T00:00:00.000Z",
};

const varianceRow: BudgetVarianceRecordRow = {
  currency: "CNY",
  budget: 100000,
  revenue: 150000,
  cost: 93400,
  difference: 6600,
  utilization: 0.934,
};

describe("BudgetsTable", () => {
  it("renders the period, amount and note", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(BudgetsTable, {
          rows: [budget],
          canWrite: true,
          onEdit: () => undefined,
          onDelete: () => undefined,
        }),
      ),
    );
    expect(html).toContain("2026-12-01 - 2026-12-31");
    expect(html).toContain("1234.56 CNY");
    expect(html).toContain("December budget");
    expect(html).toContain("billing.editBudget");
  });
});

describe("BudgetVarianceTable", () => {
  it("renders budget, actual amounts and utilization", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(BudgetVarianceTable, { rows: [varianceRow] }),
      ),
    );
    expect(html).toContain("1000.00 CNY");
    expect(html).toContain("1500.00 CNY");
    expect(html).toContain("934.00 CNY");
    expect(html).toContain("66.00 CNY");
    expect(html).toContain("93.4%");
  });
});
