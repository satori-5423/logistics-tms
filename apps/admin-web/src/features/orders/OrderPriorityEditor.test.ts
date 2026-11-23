import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Order } from "@logistics/contracts";

const state = vi.hoisted(() => ({ permissions: ["orders:write"] as string[] }));

vi.mock("../../auth.tsx", () => ({
  useAuth: () => ({ api: {}, principal: { permissions: state.permissions } }),
  hasPermission: (principal: { permissions: string[] }, permission: string) =>
    principal.permissions.includes(permission),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false, error: null }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = {
    children?: Parameters<typeof h>[2];
    label?: string;
    value?: unknown;
    helperText?: string;
    disabled?: boolean;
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
      h("input", { value: props.value as never, type: "number" }),
      h("span", null, props.helperText as never),
    );
  return {
    Button,
    Snackbar: () => null,
    Stack: withTag("div"),
    TextField,
    Typography: withTag("span"),
  };
});

import OrderPriorityEditor from "./OrderPriorityEditor.tsx";

const order = {
  id: "o1",
  reference: "ORD-1",
  priority: 7,
  status: "CREATED",
  customerId: "c1",
  customerName: "Customer",
  warehouseId: "w1",
  warehouseName: "Warehouse",
  requestedDate: null,
  remark: null,
  lineCount: 1,
  waybillNo: null,
  lines: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} as Order;

describe("OrderPriorityEditor", () => {
  it("edits the priority of a CREATED order", () => {
    state.permissions = ["orders:write"];
    const html = renderToStaticMarkup(createElement(OrderPriorityEditor, { order }));
    expect(html).toContain('value="7"');
    expect(html).toContain("orders.priorityHint");
    expect(html).toContain("orders.prioritySave");
    expect(html).toMatch(/<button disabled="">orders\.prioritySave/);
  });

  it("keeps other statuses read-only", () => {
    state.permissions = ["orders:write"];
    const html = renderToStaticMarkup(
      createElement(OrderPriorityEditor, { order: { ...order, status: "ALLOCATED" } }),
    );
    expect(html).not.toContain("<input");
    expect(html).toContain("7");
    expect(html).not.toContain("orders.prioritySave");
  });

  it("keeps CREATED orders read-only without orders:write", () => {
    state.permissions = [];
    const html = renderToStaticMarkup(createElement(OrderPriorityEditor, { order }));
    expect(html).not.toContain("<input");
    expect(html).not.toContain("orders.prioritySave");
  });
});
