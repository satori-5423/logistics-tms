import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["warehouse:read", "warehouse:write"] as string[],
  asns: [] as Array<Record<string, unknown>>,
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
    if (options.queryKey[0] === "asns") {
      return { data: { items: state.asns }, isLoading: false, isError: Boolean(state.error), error: state.error };
    }
    return { data: undefined, isLoading: false, isError: false, error: null };
  },
  useMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("@mui/icons-material/Add", () => ({ default: () => null }));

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

import AsnPanel from "./AsnPanel.tsx";

const warehouses = [
  { id: "w1", code: "WH1", name: "Shanghai Main DC", city: "Shanghai", address: null, active: true, createdAt: "2026-12-12T00:00:00.000Z" },
];

function render(): string {
  return renderToStaticMarkup(createElement(AsnPanel, { warehouses }));
}

function summary(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "a1",
    asnNo: "ASN-2026-000001",
    warehouseId: "w1",
    supplierName: "ACME Supply",
    expectedAt: "2026-12-12T10:00:00.000Z",
    status: "EXPECTED",
    lineCount: 2,
    totalQuantity: 10,
    receivedQuantity: 3,
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("AsnPanel", () => {
  it("renders the ASN row with supplier, warehouse, status and progress", () => {
    state.permissions = ["warehouse:read", "warehouse:write"];
    state.error = null;
    state.asns = [summary({})];
    const html = render();
    expect(html).toContain("warehouse.asns.title");
    expect(html).toContain("ASN-2026-000001");
    expect(html).toContain("ACME Supply");
    expect(html).toContain("Shanghai Main DC");
    expect(html).toContain("warehouse.asns.status.EXPECTED");
    expect(html).toContain("warehouse.asns.progress:3,10");
    expect(html).toContain("warehouse.asns.receive");
    expect(html).toContain("warehouse.asns.new");
  });

  it("hides the receive action for received ASNs", () => {
    state.permissions = ["warehouse:read", "warehouse:write"];
    state.error = null;
    state.asns = [summary({ status: "RECEIVED", receivedQuantity: 10 })];
    const html = render();
    expect(html).toContain("warehouse.asns.status.RECEIVED");
    expect(html).not.toContain(">warehouse.asns.receive<");
  });

  it("hides write actions for read-only staff", () => {
    state.permissions = ["warehouse:read"];
    state.error = null;
    state.asns = [summary({})];
    const html = render();
    expect(html).not.toContain(">warehouse.asns.receive<");
    expect(html).not.toContain(">warehouse.asns.new<");
  });

  it("shows the empty state", () => {
    state.permissions = ["warehouse:read"];
    state.error = null;
    state.asns = [];
    expect(render()).toContain("warehouse.asns.empty");
  });

  it("shows the localized permission block when the list is forbidden", () => {
    state.permissions = ["warehouse:read"];
    state.error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    state.asns = [];
    expect(render()).toContain("common.noPermission");
  });
});
