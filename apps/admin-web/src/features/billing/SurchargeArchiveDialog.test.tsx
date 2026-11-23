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
    Button: withTag("button"),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Typography: withTag("p"),
  };
});

import SurchargeArchiveDialog from "./SurchargeArchiveDialog.tsx";

describe("SurchargeArchiveDialog", () => {
  it("renders the archive confirmation when open", () => {
    const html = renderToStaticMarkup(
      createElement(SurchargeArchiveDialog, {
        open: true,
        busy: false,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("billing.archiveConfirmTitle");
    expect(html).toContain("billing.archive");
  });

  it("renders nothing when closed", () => {
    const html = renderToStaticMarkup(
      createElement(SurchargeArchiveDialog, {
        open: false,
        busy: false,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toBe("");
  });
});
