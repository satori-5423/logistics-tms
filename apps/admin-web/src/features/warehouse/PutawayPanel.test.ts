import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["warehouse:read", "warehouse:write"] as string[],
  error: null as unknown,
  rules: [
    { itemId: "i1", itemName: "Organic Milk 1L", zone: "COLD", updatedAt: "2026-12-12T00:00:00.000Z" },
  ],
}));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: {}, principal: { permissions: state.permissions } }),
  hasPermission: (principal: { permissions?: string[] } | null, permission: string) =>
    principal?.permissions?.includes(permission) ?? false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: { items: state.rules },
    isLoading: false,
    isError: Boolean(state.error),
    isFetching: false,
    error: state.error,
  }),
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
    Table: withTag("table"),
    TableBody: withTag("tbody"),
    TableCell: withTag("td"),
    TableHead: withTag("thead"),
    TableRow: withTag("tr"),
    TextField: withTag("div"),
    Typography: withTag("span"),
  };
});

import PutawayPanel from "./PutawayPanel.tsx";

const warehouses = [
  { id: "w1", code: "WH1", name: "Shanghai Main DC", city: "Shanghai", address: null, active: true, createdAt: "2026-12-12T00:00:00.000Z" },
];
const items = [
  { id: "i1", sku: "MILK-1L", name: "Organic Milk 1L", unit: "ea", weightKg: 1, volumeM3: 0.001, batchTracked: true, expiryTracked: true },
];

function render(permissions: string[], error: unknown = null, rules = state.rules): string {
  state.permissions = permissions;
  state.error = error;
  state.rules = rules;
  return renderToStaticMarkup(
    createElement(PutawayPanel, { warehouses, items, warehouseId: "w1" }),
  );
}

describe("PutawayPanel", () => {
  it("lists item zone rules and exposes the find-location entry point", () => {
    const html = render(["warehouse:read", "warehouse:write"]);
    expect(html).toContain("Organic Milk 1L");
    expect(html).toContain("COLD");
    expect(html).toContain("warehouse.putaway.findLocation");
    expect(html).toContain("warehouse.putaway.zoneRules");
    expect(html).toContain("warehouse.putaway.addRule");
    expect(html).toContain("warehouse.putaway.delete");
  });

  it("hides write actions for read-only staff", () => {
    const html = render(["warehouse:read"]);
    expect(html).toContain("warehouse.putaway.findLocation");
    expect(html).not.toContain("warehouse.putaway.addRule");
    expect(html).not.toContain("warehouse.putaway.delete");
  });

  it("shows the empty rule state", () => {
    const html = render(["warehouse:read", "warehouse:write"], null, []);
    expect(html).toContain("warehouse.putaway.emptyRules");
  });

  it("shows the localized permission block for forbidden responses", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(render(["warehouse:read"], error)).toContain("common.noPermission");
  });
});
