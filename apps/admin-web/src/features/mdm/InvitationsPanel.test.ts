import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["platform:admin"] as string[],
  error: null as unknown,
  mutationError: null as unknown,
  invites: [
    {
      id: "i1",
      email: "pending@example.com",
      roles: ["staff", "driver"],
      status: "PENDING",
      expiresAt: "2026-12-22T00:00:00.000Z",
      createdAt: "2026-12-15T00:00:00.000Z",
      acceptedAt: null,
    },
    {
      id: "i2",
      email: "accepted@example.com",
      roles: ["warehouse"],
      status: "ACCEPTED",
      expiresAt: "2026-12-20T00:00:00.000Z",
      createdAt: "2026-12-13T00:00:00.000Z",
      acceptedAt: "2026-12-14T00:00:00.000Z",
    },
    {
      id: "i3",
      email: "revoked@example.com",
      roles: ["finance"],
      status: "REVOKED",
      expiresAt: "2026-12-19T00:00:00.000Z",
      createdAt: "2026-12-12T00:00:00.000Z",
      acceptedAt: null,
    },
    {
      id: "i4",
      email: "expired@example.com",
      roles: ["admin"],
      status: "EXPIRED",
      expiresAt: "2026-12-10T00:00:00.000Z",
      createdAt: "2026-12-03T00:00:00.000Z",
      acceptedAt: null,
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
    t: (key: string, options?: Record<string, unknown>) => {
      if (key.startsWith("settings.role.")) {
        const role = key.slice("settings.role.".length);
        return ROLE_LABELS[role] ?? options?.defaultValue ?? key;
      }
      return options ? `${key}:${Object.values(options).join(",")}` : key;
    },
    i18n: { language: "en" },
  }),
}));

const ROLE_LABELS: Record<string, string> = {
  staff: "Staff",
  warehouse: "Warehouse",
  finance: "Finance",
  admin: "Admin",
  driver: "Driver",
  customer: "Customer",
  partner: "Partner",
};

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: unknown[] }) => {
    if (options.queryKey[0] === "platform-invites") {
      return {
        data: { items: state.invites },
        isLoading: false,
        isError: Boolean(state.error),
        error: state.error,
      };
    }
    return { data: undefined, isLoading: false, isError: false, error: null };
  },
  useMutation: () => ({
    mutate: vi.fn(),
    reset: vi.fn(),
    isPending: false,
    isError: Boolean(state.mutationError),
    error: state.mutationError,
  }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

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
    Checkbox: () => h("input", { type: "checkbox" }),
    Chip: (props: Props) => h("span", { "data-color": props.color }, props.label as never),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Divider: withTag("hr"),
    FormControlLabel: (props: { label?: unknown }) => h("label", null, props.label as never),
    Snackbar: () => null,
    Stack: withTag("div"),
    TextField: (props: Props) =>
      h("label", null, props.label as never, h("input", { value: props.value as never, readOnly: true })),
    Typography: withTag("span"),
  };
});

import InvitationsPanel, { InviteLinkBanner } from "./InvitationsPanel.tsx";

function render(
  permissions: string[],
  error: unknown = null,
  mutationError: unknown = null,
): string {
  state.permissions = permissions;
  state.error = error;
  state.mutationError = mutationError;
  return renderToStaticMarkup(createElement(InvitationsPanel));
}

describe("InvitationsPanel", () => {
  it("lists invitations with statuses, roles, dates and revoke only for pending", () => {
    state.invites = [
      {
        id: "i1",
        email: "pending@example.com",
        roles: ["staff", "driver"],
        status: "PENDING",
        expiresAt: "2026-12-22T00:00:00.000Z",
        createdAt: "2026-12-15T00:00:00.000Z",
        acceptedAt: null,
      },
      {
        id: "i2",
        email: "accepted@example.com",
        roles: ["warehouse"],
        status: "ACCEPTED",
        expiresAt: "2026-12-20T00:00:00.000Z",
        createdAt: "2026-12-13T00:00:00.000Z",
        acceptedAt: "2026-12-14T00:00:00.000Z",
      },
      {
        id: "i3",
        email: "revoked@example.com",
        roles: ["finance"],
        status: "REVOKED",
        expiresAt: "2026-12-19T00:00:00.000Z",
        createdAt: "2026-12-12T00:00:00.000Z",
        acceptedAt: null,
      },
      {
        id: "i4",
        email: "expired@example.com",
        roles: ["admin"],
        status: "EXPIRED",
        expiresAt: "2026-12-10T00:00:00.000Z",
        createdAt: "2026-12-03T00:00:00.000Z",
        acceptedAt: null,
      },
    ];
    const html = render(["platform:admin"]);
    expect(html).toContain("settings.invites.title");
    expect(html).toContain("settings.invites.new");
    expect(html).toContain("pending@example.com");
    expect(html).toContain("accepted@example.com");
    expect(html).toContain("settings.invites.status.PENDING");
    expect(html).toContain("settings.invites.status.ACCEPTED");
    expect(html).toContain("settings.invites.status.REVOKED");
    expect(html).toContain("settings.invites.status.EXPIRED");
    expect(html).toContain("Staff");
    expect(html).toContain("Driver");
    expect(html).not.toContain(">staff<");
    expect(html.match(/settings\.invites\.revoke/g)?.length).toBe(1);
    expect(html.match(/settings\.invites\.expires/g)?.length).toBe(4);
    expect(html.match(/settings\.invites\.accepted[^e]/g)?.length).toBe(1);
  });

  it("falls back to the raw code for unknown roles", () => {
    state.invites = [
      {
        id: "i9",
        email: "unknown@example.com",
        roles: ["staff", "auditor"],
        status: "PENDING",
        expiresAt: "2026-12-22T00:00:00.000Z",
        createdAt: "2026-12-15T00:00:00.000Z",
        acceptedAt: null,
      },
    ];
    const html = render(["platform:admin"]);
    expect(html).toContain("Staff");
    expect(html).toContain("auditor");
    expect(html).not.toContain(">staff<");
  });

  it("is limited to platform admins", () => {
    expect(render(["orders:read"])).toBe("");
  });

  it("shows the empty state", () => {
    state.invites = [];
    const html = render(["platform:admin"]);
    expect(html).toContain("settings.invites.empty");
    expect(html).not.toContain("settings.invites.revoke");
  });

  it("shows the localized permission block for forbidden responses", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(render(["platform:admin"], error)).toContain("common.noPermission");
  });

  it("shows revoke errors inline while keeping the list rendered", () => {
    state.invites = [
      {
        id: "i1",
        email: "pending@example.com",
        roles: ["staff"],
        status: "PENDING",
        expiresAt: "2026-12-22T00:00:00.000Z",
        createdAt: "2026-12-15T00:00:00.000Z",
        acceptedAt: null,
      },
    ];
    const html = render(["platform:admin"], null, new Error("invite is not pending"));
    expect(html).toContain("common.error: invite is not pending");
    expect(html).toContain("pending@example.com");
  });
});

describe("InviteLinkBanner", () => {
  it("shows the link with a copy action", () => {
    const html = renderToStaticMarkup(
      createElement(InviteLinkBanner, {
        email: "new@example.com",
        url: "https://admin.example.com/accept-invite?token=abc",
        onClose: () => undefined,
      }),
    );
    expect(html).toContain("settings.invites.linkHint:new@example.com");
    expect(html).toContain("https://admin.example.com/accept-invite?token=abc");
    expect(html).toContain("settings.invites.copyLink");
  });
});
