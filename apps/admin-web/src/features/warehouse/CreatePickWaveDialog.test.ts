import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Shipment } from "@logistics/contracts";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(",")}` : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@mui/icons-material/Add", () => ({ default: () => null }));

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean; label?: unknown; disabled?: boolean };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) => h("button", { disabled: props.disabled }, props.children));
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  return {
    Button,
    Checkbox: () => h("input", { type: "checkbox" }),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    FormControlLabel: (props: { label?: unknown }) => h("label", null, props.label as never),
    MenuItem: withTag("li"),
    Stack: withTag("div"),
    TextField: withTag("div"),
    Typography: withTag("span"),
  };
});

import CreatePickWaveDialog from "./CreatePickWaveDialog.tsx";

const warehouses = [
  { id: "w1", code: "WH1", name: "Shanghai Main DC", city: "Shanghai", address: null, active: true, createdAt: "2026-12-12T00:00:00.000Z" },
];
const shipments: Shipment[] = [
  { id: "s1", orderId: "o1", warehouseId: "w1", status: "CREATED", waybillNo: "WB-1", createdAt: "2026-12-12T00:00:00.000Z" },
];

function render(open: boolean): string {
  return renderToStaticMarkup(
    createElement(CreatePickWaveDialog, {
      open,
      warehouses,
      shipments,
      loading: false,
      shipmentsError: null,
      createError: null,
      pending: false,
      onClose: () => undefined,
      onSubmit: () => undefined,
    }),
  );
}

describe("CreatePickWaveDialog", () => {
  it("stays closed until opened", () => {
    expect(render(false)).toBe("");
  });

  it("requires a warehouse and shipment selection", () => {
    const html = render(true);
    expect(html).toContain("warehouse.pickWaves.createTitle");
    expect(html).toContain("warehouse.pickWaves.createHint");
    expect(html).toContain("Shanghai Main DC");
    expect(html).toMatch(/<button disabled="">warehouse\.pickWaves\.create/);
  });

});
