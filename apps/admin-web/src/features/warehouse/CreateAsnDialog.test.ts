import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(",")}` : key,
  }),
}));

vi.mock("../../components.tsx", async () => {
  const { createElement: h } = await import("react");
  return { ErrorBlock: () => h("span", null, "error-block"), LoadingBlock: () => null };
});

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean; label?: unknown; value?: unknown; disabled?: boolean };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) =>
    h("button", { disabled: props.disabled }, props.children),
  );
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  const TextField = (props: Props) =>
    h("label", null, props.label as never, props.children, h("span", null, props.value as never));
  return {
    Alert: withTag("div"),
    Button,
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Divider: withTag("hr"),
    MenuItem: withTag("li"),
    Stack: withTag("div"),
    TextField,
    Typography: withTag("span"),
  };
});

import CreateAsnDialog from "./CreateAsnDialog.tsx";

const warehouses = [
  { id: "w1", code: "WH1", name: "Shanghai Main DC", city: "Shanghai", address: null, active: true, createdAt: "2026-12-13T00:00:00.000Z" },
];
const items = [
  { id: "i1", sku: "SKU-1", name: "Widget", unit: "ea", weightKg: 1, volumeM3: 0.1, batchTracked: false, expiryTracked: false },
];

function render(overrides: Partial<{ open: boolean; pending: boolean; error: unknown }> = {}): string {
  return renderToStaticMarkup(
    createElement(CreateAsnDialog, {
      open: overrides.open ?? true,
      warehouses,
      items,
      pending: overrides.pending ?? false,
      error: overrides.error ?? null,
      onClose: () => undefined,
      onSubmit: () => undefined,
    }),
  );
}

describe("CreateAsnDialog", () => {
  it("stays closed until opened", () => {
    expect(render({ open: false })).toBe("");
  });

  it("renders the header fields, item line and actions", () => {
    const html = render();
    expect(html).toContain("warehouse.asns.createTitle");
    expect(html).toContain("warehouse.asns.asnNo");
    expect(html).toContain("warehouse.asns.supplier");
    expect(html).toContain("warehouse.asns.expectedAt");
    expect(html).toContain("Shanghai Main DC");
    expect(html).toContain("warehouse.asns.lineLabel:1");
    expect(html).toContain("warehouse.asns.addLine");
    expect(html).toContain("warehouse.asns.removeLine");
    expect(html).toContain("warehouse.asns.create");
    expect(html).not.toContain("warehouse.asns.warehouseRequired");
  });

  it("shows a localized permission block for forbidden responses", () => {
    const error = new ApiError(403, { error: { code: "FORBIDDEN", message: "missing permission" } });
    expect(render({ error })).toContain("common.noPermission");
  });

  it("shows other API errors inline", () => {
    expect(render({ error: new Error("boom") })).toContain("error-block");
  });

  it("disables both actions while the request is pending", () => {
    const html = render({ pending: true });
    expect(html).toMatch(/<button disabled="">actions\.cancel/);
    expect(html).toMatch(/<button disabled="">warehouse\.asns\.create/);
  });
});
