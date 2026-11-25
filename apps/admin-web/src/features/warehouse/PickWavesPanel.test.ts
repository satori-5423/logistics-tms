import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["warehouse:read", "warehouse:write"] as string[],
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
    const isWaveKey = options.queryKey[0] === "pick-waves";
    const isDetail = isWaveKey && typeof options.queryKey[1] === "string";
    const isIdleDetail = isWaveKey && options.queryKey[1] === null;
    const wave = {
      id: "pw1",
      warehouseId: "w1",
      status: "OPEN",
      shipmentCount: 2,
      createdAt: "2026-12-12T00:00:00.000Z",
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
    };
    return {
      data: isIdleDetail ? undefined : isDetail ? { ...wave, shipments: [], items: [] } : { items: [wave] },
      isLoading: false,
      isFetching: false,
      isError: Boolean(state.error),
      error: state.error,
    };
  },
  useMutation: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false, error: null }),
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
  return {
    Alert: withTag("div"),
    Button,
    Card: withTag("div"),
    CardContent: withTag("div"),
    Chip: (props: Props) => h("span", null, props.label as never),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Divider: withTag("hr"),
    MenuItem: withTag("li"),
    Snackbar: () => null,
    Stack: withTag("div"),
    TextField: withTag("div"),
    Typography: withTag("span"),
  };
});

import PickWavesPanel from "./PickWavesPanel.tsx";

const warehouses = [
  { id: "w1", code: "WH1", name: "Shanghai Main DC", city: "Shanghai", address: null, active: true, createdAt: "2026-12-12T00:00:00.000Z" },
];

function render(permissions: string[], error: unknown = null): string {
  state.permissions = permissions;
  state.error = error;
  return renderToStaticMarkup(createElement(PickWavesPanel, { warehouses }));
}

describe("PickWavesPanel", () => {
  it("lists waves with status, warehouse, shipment count and timestamps", () => {
    const html = render(["warehouse:read", "warehouse:write"]);
    expect(html).toContain("warehouse.pickWaves.title");
    expect(html).toContain("warehouse.pickWaves.status.OPEN");
    expect(html).toContain("Shanghai Main DC");
    expect(html).toContain("warehouse.pickWaves.shipmentCount:2");
    expect(html).toContain("warehouse.pickWaves.created");
    expect(html).toContain("warehouse.pickWaves.started");
    expect(html).toContain("warehouse.pickWaves.completed");
    expect(html).toContain("warehouse.pickWaves.details");
    expect(html).toContain("warehouse.pickWaves.new");
  });

  it("hides wave creation for read-only staff", () => {
    const html = render(["warehouse:read"]);
    expect(html).not.toContain("warehouse.pickWaves.new");
    expect(html).toContain("warehouse.pickWaves.details");
  });

  it("shows the localized permission block for forbidden responses", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(render(["warehouse:read"], error)).toContain("common.noPermission");
  });
});
