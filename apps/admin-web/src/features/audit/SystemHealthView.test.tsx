import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { PlatformHealth } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { value?: string; unit?: string }) =>
      values?.value ? `${key}:${values.value}${values.unit ?? ""}` : key,
    i18n: { language: "en" },
  }),
}));

import SystemHealthView, { SystemHealthError, SystemHealthLoading } from "./SystemHealthView.tsx";

const health: PlatformHealth = {
  status: "degraded",
  database: { ok: true, latencyMs: 12.5 },
  outbox: { pending: 3, oldestAgeSeconds: 90 },
  storage: { usedBytes: 2 * 1024 * 1024, fileCount: 4 },
  uptimeSeconds: 90061,
  issues: ["outbox"],
};

describe("SystemHealthView", () => {
  it("renders the degraded status, metrics and failed items", () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, { theme }, createElement(SystemHealthView, { health })),
    );
    expect(html).toContain("audit.healthStatus.degraded");
    expect(html).toContain("audit.healthMs:12.5");
    expect(html).toContain("audit.healthIssue.outbox");
    expect(html).toContain("audit.healthTitle");
  });

  it("renders unavailable values without crashing", () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(SystemHealthView, {
          health: {
            ...health,
            status: "unhealthy",
            database: { ok: false, latencyMs: 0 },
            outbox: { pending: null, oldestAgeSeconds: null },
            storage: { usedBytes: null, fileCount: null },
            issues: ["database"],
          },
        }),
      ),
    );
    expect(html).toContain("audit.healthStatus.unhealthy");
    expect(html).toContain("audit.healthUnavailable");
  });
});

describe("SystemHealthLoading", () => {
  it("keeps the card shell and renders placeholders", () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, { theme }, createElement(SystemHealthLoading)),
    );
    expect(html).toContain("audit.healthTitle");
    expect(html).toContain("MuiSkeleton");
  });
});

describe("SystemHealthError", () => {
  it("renders a localized error inside the card", () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, { theme }, createElement(SystemHealthError, { status: 503 })),
    );
    expect(html).toContain("audit.healthTitle");
    expect(html).toContain("audit.healthError");
    expect(html).toContain("audit.healthErrorStatus");
    expect(html).toContain('role="alert"');
  });
});
