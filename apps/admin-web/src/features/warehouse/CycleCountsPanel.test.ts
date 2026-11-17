import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "@logistics/api-client";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  permissions: ["warehouse:read", "warehouse:write"] as string[],
  counts: [] as Array<Record<string, unknown>>,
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

vi.mock("@tanstack/react-query", () => {
  const empty = { data: undefined, isLoading: false, isError: false, error: null };
  return {
    useQuery: (options: { queryKey: unknown[] }) => {
      const key = options.queryKey[0];
      if (key === "cycle-counts") {
        return { data: { items: state.counts }, isLoading: false, isError: Boolean(state.error), error: state.error };
      }
      if (key === "warehouses") {
        return { data: { items: [{ id: "w1", name: "Main DC" }] }, isLoading: false, isError: false, error: null };
      }
      return empty;
    },
    useMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
    useQueryClient: () => ({ invalidateQueries: async () => undefined }),
  };
});

vi.mock("@mui/icons-material/Add", () => ({ default: () => null }));

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) => h("button", null, props.children));
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  return {
    Alert: withTag("div"),
    Button,
    Card: withTag("div"),
    CardContent: withTag("div"),
    Chip: (props: { label?: unknown }) => h("span", null, props.label as never),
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

import CycleCountsPanel from "./CycleCountsPanel.tsx";

function render(): string {
  return renderToStaticMarkup(createElement(CycleCountsPanel));
}

describe("CycleCountsPanel", () => {
  it("renders the count list with status, progress, warehouse and time", () => {
    state.permissions = ["warehouse:read", "warehouse:write"];
    state.error = null;
    state.counts = [
      {
        id: "c1",
        warehouseId: "w1",
        status: "COUNTING",
        lineCount: 3,
        countedLines: 1,
        createdAt: "2026-12-12T02:00:00.000Z",
        completedAt: null,
      },
    ];
    const html = render();
    expect(html).toContain("warehouse.cycleCounts.title");
    expect(html).toContain("warehouse.cycleCounts.status.COUNTING");
    expect(html).toContain("warehouse.cycleCounts.progress:1,3");
    expect(html).toContain("Main DC");
    expect(html).toContain("warehouse.cycleCounts.open");
    expect(html).toContain("warehouse.cycleCounts.new");
  });

  it("hides the create entry for read-only staff", () => {
    state.permissions = ["warehouse:read"];
    state.error = null;
    state.counts = [];
    const html = render();
    expect(html).not.toContain("warehouse.cycleCounts.new");
  });

  it("shows the empty state", () => {
    state.permissions = ["warehouse:read"];
    state.error = null;
    state.counts = [];
    expect(render()).toContain("warehouse.cycleCounts.empty");
  });

  it("shows the localized permission block when the list is forbidden", () => {
    state.permissions = ["warehouse:read"];
    state.error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    state.counts = [];
    expect(render()).toContain("common.noPermission");
  });
});
