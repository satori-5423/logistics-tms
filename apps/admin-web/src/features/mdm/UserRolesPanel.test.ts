import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["platform:admin"] as string[],
  error: null as unknown,
  users: [
    {
      id: "u1",
      username: "alice",
      email: "alice@example.com",
      active: true,
      customerId: "c1",
      customerStatus: "active",
      roles: ["admin", "customer"],
      createdAt: "2026-12-13T00:00:00.000Z",
    },
    {
      id: "u2",
      username: "bob",
      email: "bob@example.com",
      active: false,
      customerId: null,
      customerStatus: "none",
      roles: ["staff"],
      createdAt: "2026-12-13T00:00:00.000Z",
    },
    {
      id: "u3",
      username: "carol",
      email: "carol@example.com",
      active: true,
      customerId: null,
      customerStatus: "pending",
      roles: ["staff"],
      createdAt: "2026-12-13T00:00:00.000Z",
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
    if (options.queryKey[0] === "platform-users") {
      return {
        data: { items: state.users },
        isLoading: false,
        isError: Boolean(state.error),
        error: state.error,
      };
    }
    if (options.queryKey[0] === "customers") {
      return {
        data: {
          items: [
            {
              id: "c1",
              code: "CUS-1",
              name: "Aurora Retail",
              contactName: null,
              contactPhone: null,
              email: null,
              city: null,
              createdAt: "2026-12-13T00:00:00.000Z",
            },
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
    isError: false,
    error: null,
  }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean; label?: unknown };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef(
    (props: Props & { disabled?: boolean; title?: string }, _ref) =>
      h("button", { disabled: props.disabled || undefined, title: props.title }, props.children),
  );
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  return {
    Alert: withTag("div"),
    Button,
    Card: withTag("div"),
    CardContent: withTag("div"),
    Checkbox: () => h("input", { type: "checkbox" }),
    Chip: (props: Props) => h("span", null, props.label as never),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Divider: withTag("hr"),
    FormControlLabel: (props: { label?: unknown }) => h("label", null, props.label as never),
    MenuItem: withTag("li"),
    Snackbar: () => null,
    Stack: withTag("div"),
    TextField: withTag("div"),
    Typography: withTag("span"),
  };
});

import UserRolesPanel from "./UserRolesPanel.tsx";

function render(permissions: string[], error: unknown = null): string {
  state.permissions = permissions;
  state.error = error;
  return renderToStaticMarkup(createElement(UserRolesPanel));
}

describe("UserRolesPanel", () => {
  it("lists users with roles, customer binding and status", () => {
    const html = render(["platform:admin"]);
    expect(html).toContain("settings.users.title");
    expect(html).toContain("alice");
    expect(html).toContain("alice@example.com");
    expect(html).toContain("bob@example.com");
    expect(html).toContain("Admin");
    expect(html).toContain("Customer");
    expect(html).toContain("Staff");
    expect(html).not.toContain(">admin<");
    expect(html).toContain("settings.users.active");
    expect(html).toContain("settings.users.inactive");
    expect(html).toContain("Aurora Retail");
    expect(html).toContain("settings.users.notBound");
    expect(html.match(/settings\.users\.editRoles/g)?.length).toBe(3);
    // The signed-in admin cannot edit their own roles.
    expect(
      html.match(
        /<button disabled="" title="settings\.users\.selfRolesHint">settings\.users\.editRoles<\/button>/g,
      )?.length,
    ).toBe(1);
    expect(html).toContain("settings.users.selfRolesHint");
    // Only customer-related accounts get a binding action.
    expect(html).toContain("settings.users.changeCustomer");
    expect(html).toContain("settings.users.bindCustomer");
    expect(html.match(/settings\.users\.(bind|change)Customer/g)?.length).toBe(2);
  });

  it("falls back to the raw code for unknown roles", () => {
    state.users = [
      {
        id: "u9",
        username: "dave",
        email: "dave@example.com",
        active: true,
        customerId: null,
        customerStatus: "none",
        roles: ["auditor"],
        createdAt: "2026-12-13T00:00:00.000Z",
      },
    ];
    const html = render(["platform:admin"]);
    expect(html).toContain("auditor");
    expect(html).toContain("<span>auditor</span>");
  });

  it("is limited to platform admins", () => {
    expect(render(["staff"])).toBe("");
  });

  it("shows the empty state", () => {
    state.users = [];
    expect(render(["platform:admin"])).toContain("settings.users.empty");
    state.users = [];
    state.users = [
      {
        id: "u1",
        username: "alice",
        email: "alice@example.com",
        active: true,
        customerId: "c1",
        customerStatus: "active",
        roles: ["admin", "customer"],
        createdAt: "2026-12-13T00:00:00.000Z",
      },
      {
        id: "u2",
        username: "bob",
        email: "bob@example.com",
        active: false,
        customerId: null,
        customerStatus: "none",
        roles: ["staff"],
        createdAt: "2026-12-13T00:00:00.000Z",
      },
      {
        id: "u3",
        username: "carol",
        email: "carol@example.com",
        active: true,
        customerId: null,
        customerStatus: "pending",
        roles: ["staff"],
        createdAt: "2026-12-13T00:00:00.000Z",
      },
    ];
  });

  it("shows the localized permission block for forbidden responses", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(render(["platform:admin"], error)).toContain("common.noPermission");
  });
});
