import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import type { DockAppointment } from "@logistics/api-client";
import AppointmentList from "./AppointmentList.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        appointments: {
          empty: "No appointments booked yet",
          cancel: "Cancel appointment",
          status: { BOOKED: "Booked", CANCELLED: "Cancelled" },
        },
      },
    },
  },
  initAsync: false,
});

const booked: DockAppointment = {
  id: "11111111-2222-3333-4444-555555555555",
  warehouseId: "warehouse-1",
  dockCode: "DOCK-1",
  startsAt: "2026-12-20T01:00:00.000Z",
  endsAt: "2026-12-20T02:00:00.000Z",
  carrierName: "Fast Freight",
  waybillNo: "WB-2026-000001",
  customerId: "customer-1",
  status: "BOOKED",
  createdAt: "2026-12-12T00:00:00.000Z",
};

const cancelled: DockAppointment = {
  ...booked,
  id: "22222222-3333-4444-5555-666666666666",
  dockCode: "DOCK-2",
  status: "CANCELLED",
};

function render(items: DockAppointment[]): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <AppointmentList
        items={items}
        warehouseNames={{ "warehouse-1": "Shanghai DC" }}
        busyId={null}
        onCancel={() => undefined}
      />
    </I18nextProvider>,
  );
}

describe("AppointmentList", () => {
  it("shows an empty state when there are no appointments", () => {
    expect(render([])).toContain("No appointments booked yet");
  });

  it("shows warehouse name, dock, status and carrier details", () => {
    const html = render([booked]);
    expect(html).toContain("Shanghai DC");
    expect(html).toContain("DOCK-1");
    expect(html).toContain("Booked");
    expect(html).toContain("Fast Freight / WB-2026-000001");
  });

  it("offers cancellation only for booked appointments", () => {
    expect(render([booked])).toContain("Cancel appointment");
    expect(render([cancelled])).toContain("Cancelled");
    expect(render([cancelled])).not.toContain("Cancel appointment");
  });
});
