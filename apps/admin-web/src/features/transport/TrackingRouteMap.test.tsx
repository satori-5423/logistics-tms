import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { TrackingEvent } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { percent?: number }) =>
      values?.percent !== undefined ? `${key}:${values.percent}` : key,
    i18n: { language: "en" },
  }),
}));

import TrackingRouteMap from "./TrackingRouteMap.tsx";

function event(id: string, latitude?: number, longitude?: number): TrackingEvent {
  return {
    id,
    waybillNo: "WB-1",
    status: "IN_TRANSIT",
    location: null,
    note: null,
    occurredAt: "2026-12-15T08:00:00.000Z",
    latitude,
    longitude,
  };
}

function render(events: TrackingEvent[]): string {
  return renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { theme },
      createElement(TrackingRouteMap, { events }),
    ),
  );
}

describe("TrackingRouteMap replay controls", () => {
  it("renders play, reset and slider controls for a route", () => {
    const html = render([event("a", 30.1, 120.2), event("b", 31.2, 121.5)]);
    expect(html).toContain("transport.routeReplayPlay");
    expect(html).toContain("transport.routeReplayReset");
    expect(html).toContain("transport.routeReplaySlider");
    expect(html).toContain("transport.routeReplayProgress:0");
    expect(html).toContain("0%");
  });

  it("keeps the empty state and hides controls with fewer than two points", () => {
    const html = render([event("a", 30.1, 120.2), event("b")]);
    expect(html).toContain("transport.routeMapEmpty");
    expect(html).not.toContain("transport.routeReplayPlay");
    expect(html).not.toContain("transport.routeReplaySlider");
  });
});
