import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, it } from "vitest";
import { ApiError, type ApiErrorBody } from "@logistics/api-client";
import type { TrackingEvent } from "@logistics/contracts";
import TrackingTimeline from "./TrackingTimeline.tsx";

const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: {
      translation: {
        tracking: {
          noEvents: "No tracking events yet.",
          notFound: "No shipment was found for that waybill number.",
        },
        status: { IN_TRANSIT: "In transit" },
        errors: {
          forbidden: "You do not have access to this action.",
          notFound: "The requested record was not found.",
          unknown: "Something went wrong. Please try again.",
        },
      },
    },
  },
  initAsync: false,
});

const event: TrackingEvent = {
  id: "11111111-2222-3333-4444-555555555555",
  waybillNo: "WB-2026-000001",
  status: "IN_TRANSIT",
  location: "Shanghai hub",
  note: null,
  occurredAt: "2026-12-12T00:00:00.000Z",
};

function apiError(status: number, code: string): ApiError {
  const body: ApiErrorBody = { error: { code, message: "server english text" } };
  return new ApiError(status, body);
}

function render(events: TrackingEvent[] | undefined, loading: boolean, error: unknown): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <TrackingTimeline events={events} loading={loading} error={error} />
    </I18nextProvider>,
  );
}

describe("TrackingTimeline", () => {
  it("renders the event status and location", () => {
    const html = render([event], false, null);
    expect(html).toContain("In transit");
    expect(html).toContain("Shanghai hub");
  });

  it("shows an empty message when there are no events", () => {
    expect(render([], false, null)).toContain("No tracking events yet.");
    expect(render(undefined, false, null)).toContain("No tracking events yet.");
  });

  it("shows a localized error instead of a silent blank area", () => {
    expect(render(undefined, false, apiError(403, "FORBIDDEN"))).toContain(
      "You do not have access to this action.",
    );
  });

  it("maps public tracking not-found errors to the shipment message", () => {
    expect(render(undefined, false, apiError(404, "NOT_FOUND"))).toContain(
      "No shipment was found for that waybill number.",
    );
  });
});
