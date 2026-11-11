import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ permissions: [] as string[] }));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: {}, principal: { permissions: authState.permissions } }),
  hasPermission: (principal: { permissions?: string[] } | null, permission: string) =>
    principal?.permissions?.includes(permission) ?? false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("@mui/icons-material/UploadFile", () => ({ default: () => null }));

vi.mock("@mui/material", async () => {
  const { createElement: h } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  return {
    Alert: withTag("div"),
    Button: withTag("button"),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Menu: () => null,
    MenuItem: withTag("li"),
    Snackbar: () => null,
    Stack: withTag("div"),
    Typography: withTag("span"),
  };
});

import MdmImportMenu from "./MdmImportMenu.tsx";

describe("MdmImportMenu permissions", () => {
  it("is hidden for staff without mdm:write", () => {
    authState.permissions = ["mdm:read"];
    expect(renderToStaticMarkup(createElement(MdmImportMenu))).toBe("");
  });

  it("renders the import entry for staff with mdm:write", () => {
    authState.permissions = ["mdm:read", "mdm:write"];
    const html = renderToStaticMarkup(createElement(MdmImportMenu));
    expect(html).toContain("mdm.import.button");
    expect(html).toContain('type="file"');
  });
});
