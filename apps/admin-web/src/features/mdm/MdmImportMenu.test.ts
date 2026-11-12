import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ permissions: [] as string[] }));
const menuState = vi.hoisted(() => ({
  items: [] as Array<{ onKeyDown?: (event: unknown) => void }>,
}));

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
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) => h("button", null, props.children));
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  const MenuItem = (props: { children?: Parameters<typeof h>[2]; onKeyDown?: (event: unknown) => void }) => {
    menuState.items.push({ onKeyDown: props.onKeyDown });
    return h("li", null, props.children);
  };
  return {
    Alert: withTag("div"),
    Button,
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Menu: withTag("div"),
    MenuItem,
    Snackbar: () => null,
    Stack: withTag("div"),
    Typography: withTag("span"),
  };
});

import MdmImportMenu from "./MdmImportMenu.tsx";

function renderMenu(): void {
  authState.permissions = ["mdm:read", "mdm:write"];
  menuState.items = [];
  renderToStaticMarkup(createElement(MdmImportMenu));
}

function itemHandlers(): Array<(event: unknown) => void> {
  return menuState.items
    .map((item) => item.onKeyDown)
    .filter((handler): handler is (event: unknown) => void => typeof handler === "function");
}

function fakeEvent(key: string, shiftKey: boolean, active: unknown, items: unknown[]) {
  return {
    key,
    shiftKey,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    currentTarget: {
      closest: () => ({
        querySelectorAll: () => items,
        ownerDocument: { activeElement: active },
      }),
    },
  };
}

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

describe("MdmImportMenu keyboard handling", () => {
  it("handles Tab on the selectable menu items, before MUI can close the menu", () => {
    renderMenu();
    expect(itemHandlers()).toHaveLength(2);
  });

  it("keeps Tab inside the menu and wraps in both directions", () => {
    renderMenu();
    const handler = itemHandlers()[0]!;
    const first = { focus: vi.fn() };
    const second = { focus: vi.fn() };
    const items = [first, second];

    const forward = fakeEvent("Tab", false, first, items);
    handler(forward);
    expect(forward.preventDefault).toHaveBeenCalled();
    expect(forward.stopPropagation).toHaveBeenCalled();
    expect(second.focus).toHaveBeenCalledTimes(1);

    const backward = fakeEvent("Tab", true, first, items);
    handler(backward);
    expect(backward.preventDefault).toHaveBeenCalled();
    expect(second.focus).toHaveBeenCalledTimes(2);
  });

  it("ignores keys other than Tab", () => {
    renderMenu();
    const handler = itemHandlers()[0]!;
    const first = { focus: vi.fn() };
    const event = fakeEvent("ArrowDown", false, first, [first]);
    handler(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(first.focus).not.toHaveBeenCalled();
  });

  it("does nothing when the menu has no enabled items", () => {
    renderMenu();
    const handler = itemHandlers()[0]!;
    const event = fakeEvent("Tab", false, null, []);
    handler(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
