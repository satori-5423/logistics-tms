import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({
  error: null as unknown,
  tenant: {
    id: "t1",
    slug: "demo",
    name: "Demo Logistics",
    timezone: "Asia/Shanghai",
    currency: "CNY",
    locale: "zh-CN",
    brandName: null as string | null,
    logoUrl: null as string | null,
    primaryColor: null as string | null,
    supportNote: null as string | null,
  },
}));

const BASE_TENANT = {
  id: "t1",
  slug: "demo",
  name: "Demo Logistics",
  timezone: "Asia/Shanghai",
  currency: "CNY",
  locale: "zh-CN",
  brandName: null,
  logoUrl: null,
  primaryColor: null,
  supportNote: null,
};

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: {}, principal: { permissions: ["platform:admin"] } }),
  hasPermission: () => true,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(",")}` : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: state.error ? undefined : state.tenant,
    isLoading: false,
    isError: Boolean(state.error),
    error: state.error,
  }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("./UserRolesPanel.tsx", () => ({ default: () => null }));
vi.mock("./InvitationsPanel.tsx", () => ({ default: () => null }));
vi.mock("./ChangeRequestsPanel.tsx", () => ({ default: () => null }));

vi.mock("@logistics/i18n", () => ({
  SUPPORTED_LANGUAGES: [
    { code: "en", label: "English" },
    { code: "zh-CN", label: "Chinese" },
    { code: "ja", label: "Japanese" },
  ],
}));

vi.mock("@logistics/ui-kit", async () => {
  const actual = await vi.importActual<typeof import("@logistics/ui-kit")>("@logistics/ui-kit");
  const { createElement: h } = await import("react");
  return {
    ...actual,
    TimezoneSelect: (props: { value: string; label?: string }) =>
      h("input", { value: props.value, "data-label": props.label }),
  };
});

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = {
    children?: Parameters<typeof h>[2];
    label?: unknown;
    value?: unknown;
    disabled?: boolean;
    helperText?: unknown;
    placeholder?: unknown;
  };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) =>
    h("button", { disabled: props.disabled }, props.children),
  );
  Button.displayName = "Button";
  const TextField = (props: Props) =>
    h(
      "label",
      null,
      props.label as never,
      h("input", {
        value: props.value as never,
        disabled: props.disabled,
        placeholder: props.placeholder as never,
      }),
      h("span", null, props.helperText as never),
      props.children,
    );
  return {
    Alert: withTag("div"),
    Button,
    Card: withTag("div"),
    CardContent: withTag("div"),
    MenuItem: withTag("li"),
    Snackbar: () => null,
    Stack: withTag("div"),
    TextField,
    Typography: withTag("span"),
  };
});

import TenantSettingsPanel from "./TenantSettingsPanel.tsx";

beforeEach(() => {
  state.error = null;
  state.tenant = { ...BASE_TENANT };
});

describe("TenantSettingsPanel", () => {
  it("prefills the tenant name, slug, time zone and defaults", () => {
    state.error = null;
    const html = renderToStaticMarkup(createElement(TenantSettingsPanel));
    expect(html).toContain("settings.title");
    expect(html).toContain("settings.subtitle");
    expect(html).toContain('value="Demo Logistics"');
    expect(html).toContain('value="demo"');
    expect(html).toContain('value="Asia/Shanghai"');
    expect(html).toContain("settings.save");
  });

  it("disables saving when nothing changed", () => {
    state.error = null;
    const html = renderToStaticMarkup(createElement(TenantSettingsPanel));
    expect(html).toContain("settings.save");
    expect(html).toMatch(/<button disabled="">settings\.save<\/button>/);
  });

  it("shows the localized permission block for forbidden responses", () => {
    state.error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(renderToStaticMarkup(createElement(TenantSettingsPanel))).toContain("common.noPermission");
  });

  it("prefills branding fields and shows format hints", () => {
    state.tenant = {
      ...BASE_TENANT,
      brandName: "Acme Logistics",
      logoUrl: "https://cdn.example.com/logo.png",
      primaryColor: "#1565C0",
      supportNote: "Call support",
    };
    const html = renderToStaticMarkup(createElement(TenantSettingsPanel));
    expect(html).toContain("settings.brandingTitle");
    expect(html).toContain("settings.brandName");
    expect(html).toContain("settings.logoUrl");
    expect(html).toContain("settings.primaryColor");
    expect(html).toContain("settings.supportNote");
    expect(html).toContain('value="Acme Logistics"');
    expect(html).toContain('value="https://cdn.example.com/logo.png"');
    expect(html).toContain('value="#1565C0"');
    expect(html).toContain('value="Call support"');
    expect(html).toContain("settings.primaryColorHint");
    expect(html).toContain("settings.logoUrlHint");
    expect(html).toContain("settings.supportNoteHint");
    expect(html).toMatch(/<button disabled="">settings\.save<\/button>/);
  });

  it("shows localized validation errors for invalid branding values", () => {
    state.tenant = {
      ...BASE_TENANT,
      brandName: "x".repeat(101),
      logoUrl: "ftp://bad.example/logo.png",
      primaryColor: "#12345",
      supportNote: "y".repeat(501),
    };
    const html = renderToStaticMarkup(createElement(TenantSettingsPanel));
    expect(html).toContain("settings.brandNameTooLong:100");
    expect(html).toContain("settings.logoUrlInvalid");
    expect(html).toContain("settings.primaryColorInvalid");
    expect(html).toContain("settings.supportNoteTooLong:500");
    expect(html).toMatch(/<button disabled="">settings\.save<\/button>/);
  });

  it("shows a length error for an overlong logo URL", () => {
    state.tenant = {
      ...BASE_TENANT,
      logoUrl: `https://cdn.example.com/${"a".repeat(500)}`,
    };
    const html = renderToStaticMarkup(createElement(TenantSettingsPanel));
    expect(html).toContain("settings.logoUrlTooLong:500");
    expect(html).not.toContain("settings.logoUrlInvalid");
  });
});
