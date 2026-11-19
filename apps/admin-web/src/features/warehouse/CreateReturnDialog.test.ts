import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Order } from "@logistics/contracts";

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: {}, principal: { permissions: ["warehouse:write"] } }),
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
  useMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
}));

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = {
    children?: Parameters<typeof h>[2];
    open?: boolean;
    value?: unknown;
    disabled?: boolean;
  };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) =>
    h("button", { disabled: props.disabled }, props.children),
  );
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  const TextField = (props: Props) => h("input", { value: props.value as never }, props.children);
  return {
    Button,
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Divider: withTag("hr"),
    Snackbar: () => null,
    Stack: withTag("div"),
    TextField,
    Typography: withTag("span"),
  };
});

import CreateReturnDialog from "./CreateReturnDialog.tsx";

const order: Order = {
  id: "o1",
  reference: "ORD-2026-000001",
  customerId: "c1",
  customerName: "ACME",
  warehouseId: "w1",
  warehouseName: "Main DC",
  status: "DELIVERED",
  requestedDate: null,
  remark: null,
  lineCount: 2,
  waybillNo: null,
  lines: [
    { id: "l1", itemId: "i1", itemName: "Widget", quantity: 5, batch: "B1", expiryDate: null },
    { id: "l2", itemId: "i2", itemName: "Gadget", quantity: 2, batch: null, expiryDate: null },
  ],
  createdAt: "2026-12-12T00:00:00.000Z",
  updatedAt: "2026-12-12T00:00:00.000Z",
};

describe("CreateReturnDialog", () => {
  it("prefills the return number, order details and line quantities", () => {
    const html = renderToStaticMarkup(createElement(CreateReturnDialog, { order, onClose: () => {} }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('value="RET-ORD-2026-000001"');
    expect(html).toContain('value="5"');
    expect(html).toContain('value="2"');
    expect(html).toContain("ACME");
    expect(html).toContain("Main DC");
    expect(html).toContain("ORD-2026-000001");
  });

  it("renders nothing when no order is selected", () => {
    const html = renderToStaticMarkup(createElement(CreateReturnDialog, { order: null, onClose: () => {} }));
    expect(html).not.toContain('role="dialog"');
  });
});
