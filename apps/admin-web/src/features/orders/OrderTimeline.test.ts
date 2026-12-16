import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";
import type { OrderTimelineEntry } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}|${JSON.stringify(options)}` : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@logistics/ui-kit", async () => {
  const actual = await vi.importActual<typeof import("@logistics/ui-kit")>("@logistics/ui-kit");
  const { createElement: h } = await import("react");
  return { ...actual, StatusChip: ({ status }: { status: string }) => h("span", null, status) };
});

vi.mock("@mui/material", async () => {
  const { createElement: h } = await import("react");
  const withTag = (tag: string) => (props: { children?: unknown }) =>
    h(tag, null, props.children as never);
  return {
    Alert: withTag("div"),
    AlertTitle: withTag("div"),
    Box: withTag("div"),
    Card: withTag("div"),
    CardContent: withTag("div"),
    CircularProgress: withTag("span"),
    Stack: withTag("div"),
    Typography: withTag("span"),
  };
});

import OrderTimeline from "./OrderTimeline.tsx";

function htmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function entry(overrides: Partial<OrderTimelineEntry>): OrderTimelineEntry {
  return {
    type: "REVISION",
    revision: 1,
    createdAt: "2026-12-12T02:00:00.000Z",
    actorUserId: null,
    status: "ALLOCATED",
    lineCount: 2,
    waybillNo: null,
    ...overrides,
  };
}

describe("OrderTimeline", () => {
  it("renders the creation node and revisions in chronological order", () => {
    const html = renderToStaticMarkup(
      createElement(OrderTimeline, {
        entries: [
          entry({ revision: 2, createdAt: "2026-12-12T04:00:00.000Z", status: "SHIPPED", waybillNo: "WB-2" }),
          entry({ type: "CREATED", revision: null, createdAt: "2026-12-12T01:00:00.000Z", status: "CREATED" }),
          entry({ revision: 1, createdAt: "2026-12-12T03:00:00.000Z", status: "ALLOCATED" }),
        ],
        loading: false,
        error: null,
      }),
    );
    const created = html.indexOf("orders.timeline.created");
    const first = html.indexOf(htmlText('orders.timeline.revision|{"revision":1}'));
    const second = html.indexOf(htmlText('orders.timeline.revision|{"revision":2}'));
    expect(created).toBeGreaterThanOrEqual(0);
    expect(first).toBeGreaterThan(created);
    expect(second).toBeGreaterThan(first);
    expect(html).toContain("SHIPPED");
    expect(html).toContain(htmlText('orders.timeline.lines|{"count":2}'));
    expect(html).toContain(htmlText('orders.timeline.waybill|{"waybill":"WB-2"}'));
    expect(html).toContain("orders.timeline.noWaybill");
  });

  it("shows the empty state when there are no entries", () => {
    const html = renderToStaticMarkup(createElement(OrderTimeline, { entries: [], loading: false, error: null }));
    expect(html).toContain("orders.timeline.title");
    expect(html).toContain("orders.timeline.empty");
  });

  it("shows the localized permission block for forbidden responses", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission: orders:read" } });
    const html = renderToStaticMarkup(createElement(OrderTimeline, { entries: [], loading: false, error }));
    expect(html).toContain("common.noPermission");
  });
});
