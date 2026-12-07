import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["platform:admin"] as string[],
  error: null as unknown,
  actionError: null as unknown,
  requests: [
    {
      id: "r1",
      entityType: "customer",
      entityId: "c1111111-1111-4111-8111-111111111111",
      changes: { name: "Aurora Retail", city: "Suzhou" },
      status: "PENDING",
      proposedBy: "u1",
      reviewedBy: null,
      reviewNote: null,
      createdAt: "2026-12-15T00:00:00.000Z",
      reviewedAt: null,
    },
    {
      id: "r2",
      entityType: "item",
      entityId: "i2222222-2222-4222-8222-222222222222",
      changes: { unit: "box", batchTracked: true, weightKg: 12 },
      status: "APPROVED",
      proposedBy: "u1",
      reviewedBy: "u2",
      reviewNote: null,
      createdAt: "2026-12-14T00:00:00.000Z",
      reviewedAt: "2026-12-14T12:00:00.000Z",
    },
    {
      id: "r3",
      entityType: "carrier",
      entityId: "k3333333-3333-4333-8333-333333333333",
      changes: { phone: null, address: "Shanghai" },
      status: "REJECTED",
      proposedBy: "u1",
      reviewedBy: "u2",
      reviewNote: "not allowed",
      createdAt: "2026-12-13T00:00:00.000Z",
      reviewedAt: "2026-12-13T12:00:00.000Z",
    },
  ] as Array<Record<string, unknown>>,
}));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({
    api: {},
    principal: { userId: "u1", permissions: state.permissions },
  }),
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
    if (options.queryKey[0] === "mdm-change-requests") {
      return {
        data: { items: state.requests },
        isLoading: false,
        isError: Boolean(state.error),
        error: state.error,
      };
    }
    if (options.queryKey[0] === "platform-users") {
      return {
        data: {
          items: [
            { id: "u1", username: "admin" },
            { id: "u2", username: "reviewer" },
          ],
        },
        isLoading: false,
        isError: false,
        error: null,
      };
    }
    return { data: undefined, isLoading: false, isError: false, error: null };
  },
  useMutation: () => ({
    mutate: vi.fn(),
    reset: vi.fn(),
    isPending: false,
    isError: Boolean(state.actionError),
    error: state.actionError,
  }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("../../components.tsx", async () => {
  const { createElement: h } = await import("react");
  return {
    ErrorBlock: () => h("span", null, "error-block"),
    LoadingBlock: () => h("span", null, "loading-block"),
  };
});

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = {
    children?: Parameters<typeof h>[2];
    open?: boolean;
    label?: unknown;
    value?: unknown;
    disabled?: boolean;
    color?: string;
  };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) =>
    h("button", { disabled: props.disabled || undefined }, props.children),
  );
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  return {
    Alert: withTag("div"),
    Button,
    Card: withTag("div"),
    CardContent: withTag("div"),
    Chip: (props: Props) => h("span", { "data-color": props.color }, props.label as never),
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

import ChangeRequestsPanel from "./ChangeRequestsPanel.tsx";

function render(permissions: string[], error: unknown = null, actionError: unknown = null): string {
  state.permissions = permissions;
  state.error = error;
  state.actionError = actionError;
  return renderToStaticMarkup(createElement(ChangeRequestsPanel));
}

describe("ChangeRequestsPanel", () => {
  it("lists change requests with readable changes, reviewers and review notes", () => {
    const html = render(["platform:admin"]);
    expect(html).toContain("settings.changeRequests.title");
    expect(html).toContain("settings.changeRequests.entity.customer");
    expect(html).toContain("settings.changeRequests.entity.item");
    expect(html).toContain("settings.changeRequests.entity.carrier");
    expect(html).toContain("settings.changeRequests.status.PENDING");
    expect(html).toContain("settings.changeRequests.status.APPROVED");
    expect(html).toContain("settings.changeRequests.status.REJECTED");
    expect(html).toContain("c1111111-1111-4111-8111-111111111111");
    expect(html).toContain("Aurora Retail");
    expect(html).toContain("Suzhou");
    expect(html).toContain("settings.changeRequests.fields.name:name");
    expect(html).toContain("settings.changeRequests.fields.unit:unit");
    expect(html).toContain("box");
    expect(html).toContain("batchTracked");
    expect(html).toContain("12");
    expect(html).toContain("-");
    expect(html).toContain("Shanghai");
    expect(html).toContain("admin");
    expect(html).toContain("reviewer");
    expect(html).toContain("not allowed");
    expect(html).toContain("settings.changeRequests.reviewNote");
  });

  it("offers approve and reject only on pending rows", () => {
    const html = render(["platform:admin"]);
    expect(html.match(/settings\.changeRequests\.approve/g)?.length).toBe(1);
    expect(html.match(/settings\.changeRequests\.reject</g)?.length).toBe(1);
  });

  it("is limited to platform admins", () => {
    expect(render(["staff"])).toBe("");
  });

  it("shows the empty state", () => {
    state.requests = [];
    const html = render(["platform:admin"]);
    expect(html).toContain("settings.changeRequests.empty");
    expect(html).not.toContain("settings.changeRequests.approve");
  });

  it("shows the localized permission block for forbidden responses", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(render(["platform:admin"], error)).toContain("common.noPermission");
  });

  it("shows action errors inline", () => {
    expect(render(["platform:admin"], null, new Error("conflict"))).toContain("error-block");
  });
});
