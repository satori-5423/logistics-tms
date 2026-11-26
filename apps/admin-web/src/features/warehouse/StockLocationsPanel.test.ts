import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";
import type { StockLocation } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["warehouse:read", "warehouse:write"] as string[],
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
  useMutation: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false, error: null }),
  useQuery: () => ({ data: { items: [] }, isLoading: false, isError: false, error: null }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("@mui/icons-material/Add", () => ({ default: () => null }));

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean; label?: unknown; id?: string; tabIndex?: number; "data-highlighted"?: string };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) => h("button", null, props.children));
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  const Chip = (props: Props) => h("span", null, props.label as never);
  return {
    Alert: withTag("div"),
    Button,
    Card: (props: Props) =>
      h(
        "div",
        { id: props.id, tabIndex: props.tabIndex, "data-highlighted": props["data-highlighted"] },
        props.children,
      ),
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
    TextField: withTag("input"),
    Typography: withTag("span"),
  };
});

import StockLocationsPanel from "./StockLocationsPanel.tsx";

function location(overrides: Partial<StockLocation>): StockLocation {
  return {
    id: "l1",
    warehouseId: "w1",
    code: "A-01",
    name: "Aisle A",
    zone: "COLD",
    capacity: 120,
    active: true,
    createdAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

const locations = [
  location({ id: "l1", code: "A-01", name: "Aisle A" }),
  location({ id: "l2", code: "A-02", name: "Aisle B", active: false }),
  location({ id: "l3", warehouseId: "w2", code: "B-01", name: "Aisle C" }),
];
const warehouses = [
  { id: "w1", code: "WH1", name: "Shanghai Main DC", city: "Shanghai", address: null, active: true, createdAt: "2026-12-12T00:00:00.000Z" },
  { id: "w2", code: "WH2", name: "Beijing North DC", city: "Beijing", address: null, active: true, createdAt: "2026-12-12T00:00:00.000Z" },
];

function render(permissions: string[], warehouseId = "", error: unknown = null, list = locations): string {
  state.permissions = permissions;
  return renderToStaticMarkup(
    createElement(StockLocationsPanel, {
      locations: list,
      warehouses,
      warehouseId,
      loading: false,
      error,
    }),
  );
}

describe("StockLocationsPanel", () => {
  it("renders location codes, names, warehouse and archived state", () => {
    const html = render(["warehouse:read", "warehouse:write"]);
    expect(html).toContain("A-01");
    expect(html).toContain("Aisle A");
    expect(html).toContain("Shanghai Main DC");
    expect(html).toContain("COLD");
    expect(html).toContain("warehouse.locations.capacityValue:0,120");
    expect(html).toContain("warehouse.locations.edit");
    expect(html).toContain("warehouse.locations.active");
    expect(html).toContain("warehouse.locations.archived");
    expect(html).toContain("warehouse.locations.new");
    expect(html).toContain('id="stock-locations"');
    expect(html).toContain("warehouse.locations.archive");
  });

  it("filters by the selected warehouse", () => {
    const html = render(["warehouse:read"], "w1");
    expect(html).toContain("A-01");
    expect(html).not.toContain("B-01");
  });

  it("hides write actions for read-only staff", () => {
    const html = render(["warehouse:read"]);
    expect(html).not.toContain("warehouse.locations.new");
    expect(html).not.toContain(">warehouse.locations.archive<");
    expect(html).not.toContain(">warehouse.locations.edit<");
  });

  it("marks the card as focusable and highlighted after a jump", () => {
    state.permissions = ["warehouse:read"];
    const html = renderToStaticMarkup(
      createElement(StockLocationsPanel, {
        locations,
        warehouses,
        warehouseId: "",
        loading: false,
        error: null,
        highlighted: true,
      }),
    );
    expect(html).toContain('id="stock-locations"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('data-highlighted="true"');
  });

  it("shows the empty state", () => {
    const html = render(["warehouse:read"], "", null, []);
    expect(html).toContain("warehouse.locations.empty");
  });

  it("shows the localized permission block for forbidden responses", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(render(["warehouse:read"], "", error)).toContain("common.noPermission");
  });
});
