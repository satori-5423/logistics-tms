import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PickWaveDetail } from "@logistics/api-client";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(",")}` : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@logistics/ui-kit", async () => {
  const { createElement: h } = await import("react");
  return {
    StatusChip: (props: { status: string }) => h("span", null, `status:${props.status}`),
  };
});

vi.mock("@mui/material", async () => {
  const { createElement: h, forwardRef } = await import("react");
  type Props = { children?: Parameters<typeof h>[2]; open?: boolean; label?: unknown; disabled?: boolean };
  const withTag = (tag: string) => (props: Props) => h(tag, null, props.children);
  const Button = forwardRef((props: Props, _ref) => h("button", { disabled: props.disabled }, props.children));
  Button.displayName = "Button";
  const Dialog = (props: Props) => (props.open ? h("div", { role: "dialog" }, props.children) : null);
  return {
    Button,
    Chip: (props: Props) => h("span", null, props.label as never),
    Dialog,
    DialogActions: withTag("div"),
    DialogContent: withTag("div"),
    DialogTitle: withTag("h2"),
    Divider: withTag("hr"),
    Stack: withTag("div"),
    Table: withTag("table"),
    TableBody: withTag("tbody"),
    TableCell: withTag("td"),
    TableHead: withTag("thead"),
    TableRow: withTag("tr"),
    Typography: withTag("span"),
  };
});

import PickWaveDetailDialog from "./PickWaveDetailDialog.tsx";

const wave: PickWaveDetail = {
  id: "pw1",
  warehouseId: "w1",
  status: "PICKING",
  shipmentCount: 2,
  createdAt: "2026-12-12T00:00:00.000Z",
  startedAt: "2026-12-12T01:00:00.000Z",
  completedAt: null,
  cancelledAt: null,
  shipments: [
    {
      id: "s1",
      orderId: "o1",
      waybillNo: "WB-1",
      status: "PICKED",
      lineCount: 2,
      quantity: 5,
      pickedQuantity: 4,
      packedQuantity: 1,
    },
  ],
  items: [
    { itemId: "i1", itemName: "Organic Milk 1L", quantity: 5, pickedQuantity: 4, packedQuantity: 1 },
  ],
};

function render(status: PickWaveDetail["status"]): string {
  return renderToStaticMarkup(
    createElement(PickWaveDetailDialog, {
      open: true,
      wave: { ...wave, status, startedAt: status === "OPEN" ? null : wave.startedAt },
      warehouseName: "Shanghai Main DC",
      loading: false,
      error: null,
      busy: false,
      canWrite: true,
      onClose: () => undefined,
      onAction: () => undefined,
    }),
  );
}

describe("PickWaveDetailDialog", () => {
  it("shows the shipments and the aggregated pick list", () => {
    const html = render("PICKING");
    expect(html).toContain("warehouse.pickWaves.status.PICKING");
    expect(html).toContain("Shanghai Main DC");
    expect(html).toContain("warehouse.pickWaves.shipmentCount:2");
    expect(html).toContain("WB-1");
    expect(html).toContain("status:PICKED");
    expect(html).toContain("Organic Milk 1L");
    expect(html).toContain("warehouse.pickWaves.pickList");
  });

  it("offers start/cancel for OPEN waves", () => {
    const html = render("OPEN");
    expect(html).toContain(">warehouse.pickWaves.start<");
    expect(html).toContain(">warehouse.pickWaves.cancel<");
    expect(html).not.toContain(">warehouse.pickWaves.complete<");
  });

  it("offers complete/cancel for PICKING waves", () => {
    const html = render("PICKING");
    expect(html).toContain(">warehouse.pickWaves.complete<");
    expect(html).toContain(">warehouse.pickWaves.cancel<");
    expect(html).not.toContain(">warehouse.pickWaves.start<");
  });

  it("hides actions without warehouse:write", () => {
    const html = renderToStaticMarkup(
      createElement(PickWaveDetailDialog, {
        open: true,
        wave: { ...wave, status: "OPEN" },
        warehouseName: "Shanghai Main DC",
        loading: false,
        error: null,
        busy: false,
        canWrite: false,
        onClose: () => undefined,
        onAction: () => undefined,
      }),
    );
    expect(html).not.toContain(">warehouse.pickWaves.start<");
    expect(html).not.toContain(">warehouse.pickWaves.cancel<");
  });

  it("offers no actions for completed waves", () => {
    const html = render("COMPLETED");
    expect(html).not.toContain(">warehouse.pickWaves.start<");
    expect(html).not.toContain(">warehouse.pickWaves.complete<");
    expect(html).not.toContain(">warehouse.pickWaves.cancel<");
  });
});
