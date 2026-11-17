import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { TrackingAlert } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { value?: string }) => (values?.value ? `${key}:${values.value}` : key),
    i18n: { language: "en" },
  }),
}));

import AlertsTable from "./AlertsTable.tsx";

const alerts: TrackingAlert[] = [
  {
    waybillNo: "WB-2026-000002",
    kind: "STALE",
    lastStatus: "IN_TRANSIT",
    lastLocation: "Shanghai",
    since: "2026-12-12T00:00:00.000Z",
    hours: 5.4,
  },
];

describe("AlertsTable", () => {
  it("renders alert columns, kind label and localized hours", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(AlertsTable, { alerts, onOpen: () => undefined }),
      ),
    );
    expect(html).toContain("transport.alertKind.STALE");
    expect(html).toContain("WB-2026-000002");
    expect(html).toContain("transport.alertHoursValue:5.4");
  });
});
