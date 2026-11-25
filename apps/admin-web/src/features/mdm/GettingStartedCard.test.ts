import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  permissions: ["platform:admin"] as string[],
  queries: {} as Record<string, { data?: unknown; isLoading?: boolean; isError?: boolean; error?: unknown }>,
  refetch: vi.fn(),
}));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: {}, principal: { permissions: state.permissions } }),
  hasPermission: (principal: { permissions?: string[] } | null, permission: string) =>
    principal?.permissions?.includes(permission) ?? false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: unknown[] }) => {
    const key = String(options.queryKey[1] ?? "");
    const entry = state.queries[key] ?? {};
    return {
      data: entry.data,
      isLoading: entry.isLoading ?? false,
      isError: entry.isError ?? false,
      error: entry.error ?? null,
      refetch: state.refetch,
    };
  },
}));

vi.mock("../../components.tsx", async () => {
  const { createElement: h } = await import("react");
  return { LoadingBlock: () => h("span", null, "loading-block") };
});

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; label?: unknown; action?: unknown };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) => h("button", null, props.children));
  Button.displayName = "Button";
  return {
    Alert: (props: Props) => h("div", null, props.children, props.action as never),
    Button,
    Card: withTag("div"),
    CardContent: withTag("div"),
    Chip: (props: Props) => h("span", null, props.label as never),
    Divider: withTag("hr"),
    Stack: withTag("div"),
    Typography: withTag("span"),
  };
});

import GettingStartedCard from "./GettingStartedCard.tsx";

function render(): string {
  return renderToStaticMarkup(createElement(GettingStartedCard));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GettingStartedCard", () => {
  it("is limited to platform admins", () => {
    state.permissions = ["orders:read"];
    state.queries = {};
    expect(render()).toBe("");
    state.permissions = ["platform:admin"];
  });

  it("marks completed steps and links each one", () => {
    state.queries = {
      tenant: { data: { id: "t1" } },
      warehouses: { data: { items: [{ id: "w1" }] } },
      customers: { data: { items: [], total: 0 } },
      items: { data: { items: [], total: 0 } },
      orders: { data: { items: [], total: 0 } },
    };
    const html = render();
    expect(html).toContain("gettingStarted.title");
    expect(html).toContain("gettingStarted.settings");
    expect(html).toContain("gettingStarted.masterData");
    expect(html).toContain("gettingStarted.firstOrder");
    expect(html).toContain("gettingStarted.complete");
    expect(html).toContain("gettingStarted.pending");
    expect(html.match(/gettingStarted\.open/g)?.length).toBe(3);
    expect(html).toContain("gettingStarted.dismiss");
  });

  it("shows the completed state when every step is done", () => {
    state.queries = {
      tenant: { data: { id: "t1" } },
      warehouses: { data: { items: [{ id: "w1" }] } },
      customers: { data: { items: [], total: 1 } },
      items: { data: { items: [], total: 1 } },
      orders: { data: { items: [], total: 1 } },
    };
    const html = render();
    expect(html).toContain("gettingStarted.allDone");
    expect(html.match(/gettingStarted\.complete/g)?.length).toBe(3);
  });

  it("stays hidden after dismissal", () => {
    state.queries = {};
    vi.stubGlobal("localStorage", {
      getItem: () => "1",
      setItem: () => undefined,
    });
    expect(render()).toBe("");
  });

  it("shows a retry hint on query errors", () => {
    state.queries = {
      tenant: { isError: true, error: new Error("offline") },
      warehouses: { data: { items: [] } },
      customers: { data: { items: [], total: 0 } },
      items: { data: { items: [], total: 0 } },
      orders: { data: { items: [], total: 0 } },
    };
    const html = render();
    expect(html).toContain("gettingStarted.error");
    expect(html).toContain("gettingStarted.retry");
  });

  it("does not block the dashboard while loading", () => {
    state.queries = { tenant: { isLoading: true } };
    const html = render();
    expect(html).toContain("loading-block");
    expect(html).toContain("gettingStarted.title");
  });
});
