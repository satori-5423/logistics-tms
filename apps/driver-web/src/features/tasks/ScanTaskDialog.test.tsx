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
  const TextField = (props: { label: string; value?: string }) =>
    h("label", null, props.label, h("input", { value: props.value ?? "", readOnly: true }));
  return {
    Alert: withTag("div"),
    Box: withTag("div"),
    Button: withTag("button"),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Stack: withTag("div"),
    TextField,
    Typography: withTag("p"),
  };
});

import ScanTaskDialog from "./ScanTaskDialog.tsx";

const task = {
  id: "11111111-2222-3333-4444-555555555555",
  waybillNo: "WB-2026-000001",
  orderId: "22222222-3333-4444-5555-666666666666",
  customerId: "33333333-4444-5555-6666-777777777777",
  status: "SHIPPED" as const,
  originCity: "Shanghai",
  destinationCity: "Hangzhou",
  estimatedDelivery: "2026-12-20",
  createdAt: "2026-12-12T00:00:00.000Z",
};

describe("ScanTaskDialog", () => {
  it("renders the scan and manual waybill form when open", () => {
    const html = renderToStaticMarkup(
      createElement(ScanTaskDialog, {
        open: true,
        tasks: [task],
        onClose: () => undefined,
        onOpenTask: () => undefined,
      }),
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("tasks.scanTitle");
    expect(html).toContain("tasks.scanHint");
    expect(html).toContain("tasks.scanStart");
    expect(html).toContain("tasks.scanInputLabel");
    expect(html).toContain("actions.cancel");
    expect(html).toContain("tasks.scanOpen");
  });

  it("renders nothing when closed", () => {
    const html = renderToStaticMarkup(
      createElement(ScanTaskDialog, {
        open: false,
        tasks: [task],
        onClose: () => undefined,
        onOpenTask: () => undefined,
      }),
    );
    expect(html).toBe("");
  });
});
