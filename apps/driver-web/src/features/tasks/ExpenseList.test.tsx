import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { DriverExpense } from "@logistics/api-client";
import ExpenseList from "./ExpenseList.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        tasks: {
          expensesEmpty: "No expenses reported yet",
          expenseCategories: { TOLL: "Toll", PARKING: "Parking" },
          expenseStatus: { SUBMITTED: "Submitted", REJECTED: "Rejected" },
          expenseReviewNote: "Review note",
        },
      },
    },
  },
  initAsync: false,
});

const items: DriverExpense[] = [
  {
    id: "e1",
    waybillNo: "WB-2026-000001",
    driverUserId: "d1",
    category: "TOLL",
    amount: 1250,
    currency: "CNY",
    incurredOn: "2026-12-16",
    note: "Bridge toll",
    status: "SUBMITTED",
    reviewedBy: null,
    reviewNote: null,
    reviewedAt: null,
    createdAt: "2026-12-16T08:00:00.000Z",
  },
  {
    id: "e2",
    waybillNo: "WB-2026-000001",
    driverUserId: "d1",
    category: "PARKING",
    amount: 500,
    currency: "JPY",
    incurredOn: "2026-12-15",
    note: null,
    status: "REJECTED",
    reviewedBy: "r1",
    reviewNote: "Receipt missing",
    reviewedAt: "2026-12-15T09:00:00.000Z",
    createdAt: "2026-12-15T08:00:00.000Z",
  },
];

describe("ExpenseList", () => {
  it("shows an empty state when there are no expenses", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ExpenseList items={[]} />
      </I18nextProvider>,
    );
    expect(html).toContain("No expenses reported yet");
  });

  it("shows category, amount, currency, date, status and notes", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ExpenseList items={items} />
      </I18nextProvider>,
    );
    expect(html).toContain("Toll");
    expect(html).toContain("CN\u00a512.50");
    expect(html).toContain("Submitted");
    expect(html).toContain("Bridge toll");
    expect(html).toContain("Parking");
    expect(html).toContain("\u00a5500");
    expect(html).toContain("Rejected");
    expect(html).toContain("Receipt missing");
  });
});
