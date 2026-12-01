import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { TemperatureAlert } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}:${Object.values(values).join(",")}` : key,
    i18n: { language: "en" },
  }),
}));

import TemperatureAlertsTable from "./TemperatureAlertsTable.tsx";

const alerts: TemperatureAlert[] = [
  {
    id: "alert-1",
    waybillNo: "WB-2026-000001",
    celsius: 9.5,
    recordedAt: "2026-12-12T08:30:00.000Z",
    location: "Shanghai",
    direction: "HIGH",
    minC: 2,
    maxC: 8,
  },
  {
    id: "alert-2",
    waybillNo: "WB-2026-000002",
    celsius: -1,
    recordedAt: "2026-12-12T09:30:00.000Z",
    location: null,
    direction: "LOW",
    minC: 0,
    maxC: 4,
  },
];

describe("TemperatureAlertsTable", () => {
  it("renders direction, measured temperature, threshold and location", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(TemperatureAlertsTable, { alerts, onOpen: () => undefined }),
      ),
    );
    expect(html).toContain("WB-2026-000001");
    expect(html).toContain("transport.temperatureDirection.HIGH");
    expect(html).toContain("transport.temperatureDirection.LOW");
    expect(html).toContain("transport.temperatureCelsiusValue:9.5");
    expect(html).toContain("transport.temperatureRangeValue:2.0,8.0");
    expect(html).toContain("Shanghai");
    expect(html).toContain("transport.temperatureCelsiusValue:-1.0");
  });
});
