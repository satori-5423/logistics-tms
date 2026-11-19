import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["warehouse:read", "warehouse:write"] as string[],
  returns: [] as Array<Record<string, unknown>>,
  error: null as unknown,
}));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: {}, principal: { permissions: state.permissions } }),
  hasPermission: (principal: { permissions?: string[] } | null, permission: string) =>
    principal?.permissions?.includes(permission) ?? false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(",")}` : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: unknown[] }) => {
    const key = options.queryKey[0];
    if (key === "returns") {
      return { data: { items: state.returns }, isLoading: false, isError: Boolean(state.error), error: state.error };
    }
    if (key === "customers") {
      return { data: { items: [{ id: "c1", name: "ACME" }] }, isLoading: false, isError: false, error: null };
    }
    return { data: undefined, isLoading: false, isError: false, error: null };
  },
  useMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean; label?: unknown };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) => h("button", null, props.children));
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  const Chip = (props: Props) => h("span", null, props.label as never);
  return {
    Alert: withTag("div"),
    Button,
    Card: withTag("div"),
    CardContent: withTag("div"),
    Chip,
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Divider: withTag("hr"),
    MenuItem: withTag("li"),
    Snackbar: () => null,
    Stack: withTag("div"),
    TextField: (props: Props & { label?: unknown }) => h("label", null, props.label as never, props.children),
    Typography: withTag("span"),
  };
});

import ReturnsPanel from "./ReturnsPanel.tsx";

const warehouses = [
  { id: "w1", code: "WH1", name: "Shanghai Main DC", city: "Shanghai", address: null, active: true, createdAt: "2026-12-12T00:00:00.000Z" },
];

function render(): string {
  return renderToStaticMarkup(createElement(ReturnsPanel, { warehouses }));
}

function summary(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "r1",
    returnNo: "RET-ORD-2026-000001",
    customerId: "c1",
    originalOrderNo: "ORD-2026-000001",
    warehouseId: "w1",
    status: "RECEIVED",
    lineCount: 2,
    totalQuantity: 5,
    createdAt: "2026-12-12T00:00:00.000Z",
    disposedAt: null,
    ...overrides,
  };
}

describe("ReturnsPanel", () => {
  it("renders the return with status, order, customer, warehouse and quantities", () => {
    state.permissions = ["warehouse:read", "warehouse:write"];
    state.error = null;
    state.returns = [summary({})];
    const html = render();
    expect(html).toContain("warehouse.returns.title");
    expect(html).toContain("RET-ORD-2026-000001");
    expect(html).toContain("warehouse.returns.status.RECEIVED");
    expect(html).toContain("ORD-2026-000001");
    expect(html).toContain("ACME");
    expect(html).toContain("Shanghai Main DC");
    expect(html).toContain("warehouse.returns.lineCount:2");
    expect(html).toContain("warehouse.returns.units:5");
    expect(html).toContain("warehouse.returns.dispose");
  });

  it("hides disposal for already disposed returns", () => {
    state.permissions = ["warehouse:read", "warehouse:write"];
    state.error = null;
    state.returns = [summary({ status: "DISPOSED" })];
    const html = render();
    expect(html).toContain("warehouse.returns.status.DISPOSED");
    expect(html).not.toContain(">warehouse.returns.dispose<");
  });

  it("hides disposal for read-only staff", () => {
    state.permissions = ["warehouse:read"];
    state.error = null;
    state.returns = [summary({})];
    expect(render()).not.toContain(">warehouse.returns.dispose<");
  });

  it("shows the empty state", () => {
    state.permissions = ["warehouse:read"];
    state.error = null;
    state.returns = [];
    expect(render()).toContain("warehouse.returns.empty");
  });

  it("shows the localized permission block when the list is forbidden", () => {
    state.permissions = ["warehouse:read"];
    state.error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    state.returns = [];
    expect(render()).toContain("common.noPermission");
  });
});
