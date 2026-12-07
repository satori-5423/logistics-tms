import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { DriverExpense } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

import DriverExpensesTable from "./DriverExpensesTable.tsx";

const rows: DriverExpense[] = [
  {
    id: "expense-1",
    waybillNo: "WB-2026-000001",
    driverUserId: "driver-uuid-1",
    category: "TOLL",
    amount: 123456,
    currency: "CNY",
    incurredOn: "2026-12-15",
    note: "Expressway toll",
    status: "SUBMITTED",
    reviewedBy: null,
    reviewNote: null,
    reviewedAt: null,
    createdAt: "2026-12-15T08:00:00.000Z",
  },
  {
    id: "expense-2",
    waybillNo: "WB-2026-000002",
    driverUserId: "driver-uuid-2",
    category: "PARKING",
    amount: 5000,
    currency: "JPY",
    incurredOn: "2026-12-14",
    note: null,
    status: "APPROVED",
    reviewedBy: "finance-user",
    reviewNote: "Approved by finance",
    reviewedAt: "2026-12-15T09:00:00.000Z",
    createdAt: "2026-12-14T08:00:00.000Z",
  },
];

function render(canWrite: boolean): string {
  return renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { theme },
      createElement(DriverExpensesTable, {
        rows,
        canWrite,
        onApprove: () => undefined,
        onReject: () => undefined,
      }),
    ),
  );
}

describe("DriverExpensesTable", () => {
  it("renders expense fields, currency-aware amounts and statuses", () => {
    const html = render(true);
    expect(html).toContain("WB-2026-000001");
    expect(html).toContain("driver-uuid-1");
    expect(html).toContain("billing.driverExpenseCategory.TOLL");
    expect(html).toContain("1234.56 CNY");
    expect(html).toContain("5000 JPY");
    expect(html).toContain("Expressway toll");
    expect(html).toContain("Approved by finance");
    expect(html).toContain("billing.driverExpenseStatus.SUBMITTED");
    expect(html).toContain("billing.driverExpenseStatus.APPROVED");
  });

  it("shows review actions only for submitted rows with billing:write", () => {
    const writable = render(true);
    expect(writable).toContain("billing.approve");
    expect(writable).toContain("billing.reject");

    const readOnly = render(false);
    expect(readOnly).not.toContain("billing.approve");
    expect(readOnly).not.toContain("billing.reject");
  });
});
