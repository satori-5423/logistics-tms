import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Order } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(",")}` : key,
  }),
}));

vi.mock("./ApiErrorAlert.tsx", async () => {
  const { createElement: h } = await import("react");
  return { default: () => h("span", null, "api-error") };
});

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = {
    children?: Parameters<typeof h>[2];
    open?: boolean;
    label?: string;
    value?: unknown;
    disabled?: boolean;
  };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) =>
    h("button", { disabled: props.disabled }, props.children),
  );
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  const TextField = (props: Props) =>
    h("label", null, props.label as never, h("input", { type: "number", value: props.value as never }));
  return {
    Alert: withTag("div"),
    Button,
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Divider: withTag("hr"),
    Stack: withTag("div"),
    TextField,
    Typography: withTag("span"),
  };
});

import SplitOrderDialog from "./SplitOrderDialog.tsx";

const order = {
  id: "o1",
  reference: "ORD-1",
  customerId: "c1",
  customerName: "Customer",
  warehouseId: "w1",
  warehouseName: "Warehouse",
  status: "CREATED",
  priority: 0,
  requestedDate: null,
  remark: null,
  lineCount: 2,
  waybillNo: null,
  lines: [
    { id: "l1", itemId: "i1", itemName: "Organic Milk 1L", quantity: 5, batch: null, expiryDate: null },
    { id: "l2", itemId: "i2", itemName: "USB-C Cable 2m", quantity: 4, batch: null, expiryDate: null },
  ],
  createdAt: "2026-12-12T00:00:00.000Z",
  updatedAt: "2026-12-12T00:00:00.000Z",
} as Order;

function render(overrides: Partial<{ pending: boolean; error: unknown; order: Order | null }> = {}): string {
  return renderToStaticMarkup(
    createElement(SplitOrderDialog, {
      order: overrides.order === undefined ? order : overrides.order,
      pending: overrides.pending ?? false,
      error: overrides.error ?? null,
      onClose: () => undefined,
      onConfirm: () => undefined,
    }),
  );
}

describe("SplitOrderDialog", () => {
  it("stays closed without an order", () => {
    expect(render({ order: null })).toBe("");
  });

  it("lists the order lines with available quantities", () => {
    const html = render();
    expect(html).toContain("orders.splitTitle");
    expect(html).toContain("orders.splitHint");
    expect(html).toContain("Organic Milk 1L");
    expect(html).toContain("USB-C Cable 2m");
    expect(html).toContain("orders.splitAvailable:5");
    expect(html).toContain("orders.splitAvailable:4");
    expect(html).toContain("orders.splitMove");
  });

  it("keeps submit disabled until units are moved", () => {
    const html = render();
    expect(html).toContain("orders.splitEmpty");
    expect(html).toMatch(/<button disabled="">orders\.splitSubmit/);
  });

  it("shows the API error inside the dialog", () => {
    expect(render({ error: new Error("conflict") })).toContain("api-error");
  });

  it("disables both actions while the request is pending", () => {
    const html = render({ pending: true });
    expect(html).toMatch(/<button disabled="">actions\.cancel/);
    expect(html).toMatch(/<button disabled="">orders\.splitSubmit/);
  });
});
