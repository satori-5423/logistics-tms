import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { DriverWaybill } from "@logistics/api-client";
import TaskCard from "./TaskCard.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        tasks: { estimated: "Estimated delivery", noEstimated: "Not set" },
        status: { SHIPPED: "Shipped" },
      },
    },
  },
  initAsync: false,
});

const task: DriverWaybill = {
  id: "11111111-2222-3333-4444-555555555555",
  waybillNo: "WB-2026-000001",
  orderId: "22222222-3333-4444-5555-666666666666",
  customerId: "33333333-4444-5555-6666-777777777777",
  status: "SHIPPED",
  originCity: "Shanghai",
  destinationCity: "Hangzhou",
  estimatedDelivery: "2026-12-20",
  createdAt: "2026-12-12T00:00:00.000Z",
};

describe("TaskCard", () => {
  it("shows waybill, status, route and estimate", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <TaskCard task={task} onOpen={() => undefined} />
      </I18nextProvider>,
    );
    expect(html).toContain("WB-2026-000001");
    expect(html).toContain("Shipped");
    expect(html).toContain("Shanghai - Hangzhou");
    expect(html).toContain("Dec 20, 2026");
  });

  it("falls back when no estimate is set", () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <TaskCard task={{ ...task, estimatedDelivery: null }} onOpen={() => undefined} />
      </I18nextProvider>,
    );
    expect(html).toContain("Not set");
  });
});
