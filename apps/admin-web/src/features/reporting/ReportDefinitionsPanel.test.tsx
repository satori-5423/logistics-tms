import { ThemeProvider } from "@mui/material";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "@logistics/ui-kit";
import type { ReportingDefinitionRun } from "@logistics/api-client";
import type { ReportingDefinition } from "@logistics/contracts";

const state = vi.hoisted(() => ({
  permissions: ["reporting:read", "reporting:write"] as string[],
  definitions: [] as ReportingDefinition[],
  error: null as unknown,
  loading: false,
  runResult: undefined as ReportingDefinitionRun | undefined,
}));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({
    api: { reporting: {} },
    principal: { permissions: state.permissions },
  }),
  hasPermission: (_principal: unknown, permission: string) =>
    state.permissions.includes(permission),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: state.error ? undefined : { items: state.definitions },
    isLoading: state.loading,
    isError: Boolean(state.error),
    error: state.error,
  }),
  useMutation: () => ({
    mutate: vi.fn(),
    reset: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
    data: state.runResult,
  }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}:${Object.values(values).join(",")}` : key,
    i18n: { language: "en" },
  }),
}));

import ReportDefinitionsPanel from "./ReportDefinitionsPanel.tsx";

const definition: ReportingDefinition = {
  id: "d1",
  name: "Daily operations",
  description: "Warehouse throughput",
  source: "operations",
  groupBy: "warehouse",
  createdBy: "u1",
  createdAt: "2026-12-15T00:00:00.000Z",
  updatedAt: "2026-12-15T00:00:00.000Z",
};

function render(): string {
  return renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { theme },
      createElement(ReportDefinitionsPanel),
    ),
  );
}

describe("ReportDefinitionsPanel", () => {
  beforeEach(() => {
    state.permissions = ["reporting:read", "reporting:write"];
    state.definitions = [];
    state.error = null;
    state.loading = false;
    state.runResult = undefined;
  });

  it("shows loading and empty states", () => {
    state.loading = true;
    expect(render()).toContain("common.loading");

    state.loading = false;
    expect(render()).toContain("reporting.definitionsEmpty");
  });

  it("shows an inline list error", () => {
    state.error = new Error("boom");
    expect(render()).toContain("boom");
  });

  it("hides write actions for reporting:read users", () => {
    state.permissions = ["reporting:read"];
    state.definitions = [definition];
    const html = render();
    expect(html).toContain("Daily operations");
    expect(html).toContain("reporting.definitionsReadOnly");
    expect(html).not.toContain("reporting.newDefinition");
    expect(html).not.toContain("reporting.editDefinition");
    expect(html).not.toContain("reporting.deleteDefinition");
  });

  it("renders write actions and a run result", () => {
    state.definitions = [definition];
    state.runResult = {
      definition,
      report: {
        from: "2026-12-01",
        to: "2026-12-31",
        groupBy: "warehouse",
        rows: [
          {
            key: "wh1",
            label: "Shanghai",
            orderCount: 5,
            shippedCount: 4,
            deliveredCount: 3,
            cancelledCount: 0,
            avgShipHours: 1.5,
            avgDeliveryHours: 2,
          },
        ],
      },
    };
    const html = render();
    expect(html).toContain("reporting.newDefinition");
    expect(html).toContain("reporting.editDefinition");
    expect(html).toContain("reporting.deleteDefinition");
    expect(html).toContain("reporting.definitionRun");
    expect(html).toContain("Shanghai");
  });
});
