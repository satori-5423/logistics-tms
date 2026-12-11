import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@mui/material", async () => {
  const { createElement: h } = await import("react");
  type Children = { children?: Parameters<typeof h>[2] };
  const withTag = (tag: string) => (props: Children) => h(tag, null, props.children);
  const Dialog = (props: { open: boolean; children?: Parameters<typeof h>[2] }) =>
    props.open ? h("div", { role: "dialog" }, props.children) : null;
  return {
    Alert: withTag("div"),
    Box: withTag("div"),
    Button: withTag("button"),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    GlobalStyles: () => null,
    Stack: withTag("div"),
    Typography: withTag("span"),
  };
});

import BarcodeDialog from "./BarcodeDialog.tsx";

const props = {
  title: "mdm.items.barcodeTitle",
  heading: "ORD-2026-000003",
  label: "Waybill",
  value: "WB-2026-000003",
  onClose: () => {},
};

describe("BarcodeDialog", () => {
  it("renders the dialog with the encoded value when open", () => {
    const html = renderToStaticMarkup(createElement(BarcodeDialog, { ...props, open: true }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain("ORD-2026-000003");
    expect(html).toContain("WB-2026-000003");
  });

  it("renders nothing when closed", () => {
    const html = renderToStaticMarkup(createElement(BarcodeDialog, { ...props, open: false }));
    expect(html).not.toContain('role="dialog"');
    expect(html).toBe("");
  });

  it("warns instead of drawing bars for characters outside Code 128", () => {
    const html = renderToStaticMarkup(
      createElement(BarcodeDialog, { ...props, value: "\u8fd0\u5355-1", open: true }),
    );
    expect(html).toContain("mdm.barcode.unsupported");
  });
});
