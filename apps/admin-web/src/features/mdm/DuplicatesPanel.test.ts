import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  permissions: ["mdm:read", "mdm:write"] as string[],
  loading: false,
  error: null as unknown,
  groups: [
    {
      key: "acme@example.com",
      matchType: "email",
      customers: [
        {
          id: "c1",
          code: "CUS-2026-000001",
          name: "Acme One",
          email: "acme@example.com",
          phone: "13800000000",
        },
        {
          id: "c2",
          code: "CUS-2026-000002",
          name: "Acme Two",
          email: "acme@example.com",
          phone: null,
        },
      ],
    },
  ] as Array<Record<string, unknown>>,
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
  }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: unknown[] }) => {
    if (options.queryKey[0] === "customer-duplicates") {
      return {
        data: state.loading || state.error ? undefined : { items: state.groups },
        isLoading: state.loading,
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
    isError: false,
    error: null,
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
  };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) =>
    h("button", { disabled: props.disabled || undefined }, props.children),
  );
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  return {
    Alert: withTag("div"),
    AlertTitle: withTag("strong"),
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
    TextField: (props: Props) =>
      h("label", { "data-value": props.value as never, "data-disabled": props.disabled as never }, props.label as never, props.children),
    Typography: withTag("span"),
  };
});

import DuplicatesPanel, { MergeErrorView } from "./DuplicatesPanel.tsx";

function render(permissions: string[] = ["mdm:read", "mdm:write"]): string {
  state.permissions = permissions;
  return renderToStaticMarkup(createElement(DuplicatesPanel));
}

describe("DuplicatesPanel", () => {
  it("shows a loading state", () => {
    state.loading = true;
    state.error = null;
    expect(render()).toContain("loading-block");
    state.loading = false;
  });

  it("shows an empty state when no duplicates exist", () => {
    state.loading = false;
    state.error = null;
    const groups = state.groups;
    state.groups = [];
    const html = render();
    state.groups = groups;
    expect(html).toContain("mdm.duplicates.empty");
    expect(html).not.toContain("mdm.duplicates.merge");
  });

  it("renders duplicate groups with customer details and default selections", () => {
    state.loading = false;
    state.error = null;
    const html = render();
    expect(html).toContain("mdm.duplicates.hint");
    expect(html).toContain("mdm.duplicates.matchType.email");
    expect(html).toContain("acme@example.com");
    expect(html).toContain("CUS-2026-000001");
    expect(html).toContain("Acme One");
    expect(html).toContain("CUS-2026-000002");
    expect(html).toContain("Acme Two");
    expect(html).toContain("13800000000");
    expect(html).toContain('data-value="c1"');
    expect(html).toContain('data-value="c2"');
    expect(html).toContain("mdm.duplicates.source");
    expect(html).toContain("mdm.duplicates.target");
    expect(html).toMatch(/<button>mdm\.duplicates\.merge<\/button>/);
    expect(html).not.toContain("mdm.duplicates.readOnly");
  });

  it("keeps read-only users on a disabled merge with a hint", () => {
    const html = render(["mdm:read"]);
    expect(html).toMatch(/<button disabled="">mdm\.duplicates\.merge<\/button>/);
    expect(html).toContain("mdm.duplicates.readOnly");
    expect(html).toContain('data-disabled="true"');
  });

  it("shows the localized permission block when duplicates are forbidden", () => {
    state.error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(render()).toContain("common.noPermission");
    state.error = null;
  });

  it("renders generic list errors", () => {
    state.error = new Error("offline");
    expect(render()).toContain("error-block");
    state.error = null;
  });
});

describe("MergeErrorView", () => {
  it("lists blocked references from a 409 conflict", () => {
    const error = new ApiError(409, {
      error: {
        code: "CONFLICT",
        message: "customer has references and cannot be merged",
        details: { references: ["orders", "customer_contact", "custom_ref"] },
      },
    });
    const html = renderToStaticMarkup(createElement(MergeErrorView, { error }));
    expect(html).toContain("mdm.duplicates.conflictTitle");
    expect(html).toContain("mdm.duplicates.conflictHint");
    expect(html).toContain("mdm.duplicates.references.orders:orders");
    expect(html).toContain("mdm.duplicates.references.customer_contact:customer_contact");
    expect(html).toContain("mdm.duplicates.references.custom_ref:custom_ref");
  });

  it("shows the localized forbidden block for 403", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(renderToStaticMarkup(createElement(MergeErrorView, { error }))).toContain(
      "common.noPermission",
    );
  });

  it("shows generic API errors such as 422", () => {
    const error = new ApiError(422, {
      error: { code: "UNPROCESSABLE", message: "customer reference check unavailable" },
    });
    const html = renderToStaticMarkup(createElement(MergeErrorView, { error }));
    expect(html).toContain("customer reference check unavailable");
  });

  it("renders nothing without an error", () => {
    expect(renderToStaticMarkup(createElement(MergeErrorView, { error: null }))).toBe("");
  });
});
