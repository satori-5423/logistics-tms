import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

const state = vi.hoisted(() => ({ error: null as unknown }));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: {}, principal: { permissions: ["platform:admin"] } }),
  hasPermission: () => true,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: state.error
      ? undefined
      : { id: "t1", slug: "demo", name: "Demo Logistics", timezone: "Asia/Shanghai", currency: "CNY", locale: "zh-CN" },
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
  const { createElement: h } = await import("react");
  return {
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
  };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) =>
    h("button", { disabled: props.disabled }, props.children),
  );
  Button.displayName = "Button";
  const TextField = (props: Props) =>
    h("label", null, props.label as never, h("input", { value: props.value as never, disabled: props.disabled }), props.children);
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
});
