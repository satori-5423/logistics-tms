import type { ReactElement } from "react";
import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import { KpiTable, OperationsTable, SummaryTable } from "./ReportTables.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        reports: {
          group: "Group",
          orders: "Orders",
          delivered: "Delivered",
          cancelled: "Cancelled",
          revenue: "Revenue",
          shipped: "Shipped",
          otif: "OTIF",
          perfectOrder: "Perfect orders",
          exceptionRate: "Exception rate",
          avgShipHours: "Avg ship (h)",
          avgDeliveryHours: "Avg delivery (h)",
          unrouted: "Not shipped",
        },
      },
    },
  },
  initAsync: false,
});

function render(node: ReactElement): string {
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
}

describe("ReportTables", () => {
  it("renders summary totals and revenue", () => {
    const html = render(
      <SummaryTable
        locale="en"
        group="day"
        rows={[
          {
            key: "2026-12-01",
            label: "2026-12-01",
            orderCount: 3,
            deliveredCount: 2,
            cancelledCount: 1,
            revenueAmount: 12345,
            currency: "CNY",
          },
        ]}
      />,
    );
    expect(html).toContain("2026-12-01");
    expect(html).toContain("CN\u00a5123.45");
  });

  it("maps the unrouted placeholder in route grouping", () => {
    const html = render(
      <SummaryTable
        locale="en"
        group="route"
        rows={[
          {
            key: "unrouted",
            label: "? -> ?",
            orderCount: 2,
            deliveredCount: 0,
            cancelledCount: 0,
            revenueAmount: 0,
            currency: "CNY",
          },
        ]}
      />,
    );
    expect(html).toContain("Not shipped");
    expect(html).not.toContain("? -> ?");
  });

  it("renders KPI percentages and dashes for missing rates", () => {
    const html = render(
      <KpiTable
        locale="en"
        rows={[
          {
            key: "day",
            label: "Day",
            orderCount: 4,
            deliveredCount: 3,
            promisedDeliveredCount: 3,
            onTimeDeliveredCount: 3,
            perfectOrderCount: 2,
            exceptionCount: 0,
            otifRate: 0.9,
            perfectOrderRate: null,
            exceptionRate: 0,
          },
        ]}
      />,
    );
    expect(html).toContain("90%");
    expect(html).toContain("-");
  });

  it("renders operations with dash hours when missing", () => {
    const html = render(
      <OperationsTable
        locale="en"
        rows={[
          {
            key: "wh",
            label: "Shanghai DC",
            orderCount: 2,
            shippedCount: 2,
            deliveredCount: 1,
            cancelledCount: 0,
            avgShipHours: 12.34,
            avgDeliveryHours: null,
          },
        ]}
      />,
    );
    expect(html).toContain("Shanghai DC");
    expect(html).toContain("12.3");
  });
});
