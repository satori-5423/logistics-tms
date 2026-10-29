import { describe, expect, it } from "vitest";
import type { Customer, ShipmentDetail, Warehouse } from "@logistics/contracts";
import { buildHandover, handoverCsv, type HandoverManifest } from "./handover.ts";

const shipmentId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const orderId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const warehouseId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const customerId = "33333333-3333-4333-8333-333333333333";
const lineId = "22222222-2222-4222-8222-222222222222";
const itemId = "11111111-1111-4111-8111-111111111111";
const now = "2026-12-09T00:00:00.000Z";

const shipment: ShipmentDetail = {
  id: shipmentId,
  orderId,
  warehouseId,
  status: "PICKED",
  waybillNo: "WB-1",
  createdAt: now,
  lines: [
    {
      id: lineId,
      shipmentId,
      orderLineId: null,
      itemId,
      itemName: "Widget",
      quantity: 5,
      pickedQuantity: 5,
      packedQuantity: 3,
    },
    {
      id: "44444444-4444-4444-8444-444444444444",
      shipmentId,
      orderLineId: null,
      itemId,
      itemName: "Gadget",
      quantity: 2,
      pickedQuantity: 2,
      packedQuantity: 2,
    },
  ],
};

const customer: Customer = {
  id: customerId,
  code: "CUS-1",
  name: 'ACME, "North" Ltd',
  contactName: "Li, Wei",
  contactPhone: "+86 138",
  email: null,
  city: "Shanghai",
  createdAt: now,
};

const warehouse: Warehouse = {
  id: warehouseId,
  code: "WH-1",
  name: "Shanghai DC",
  city: "Shanghai",
  address: "123 Dock Road",
  active: true,
  createdAt: now,
};

describe("buildHandover", () => {
  it("maps the shipment, recipient, lines and totals", () => {
    const manifest = buildHandover(shipment, { customerId, customer, warehouse });

    expect(manifest).toMatchObject({
      shipmentId,
      orderId,
      waybillNo: "WB-1",
      status: "PICKED",
      createdAt: now,
      recipient: {
        id: customerId,
        name: 'ACME, "North" Ltd',
        contactName: "Li, Wei",
        contactPhone: "+86 138",
        city: "Shanghai",
      },
      warehouse: { id: warehouseId, name: "Shanghai DC", address: "123 Dock Road" },
      totals: { lineCount: 2, quantity: 7, pickedQuantity: 7, packedQuantity: 5 },
    });
    expect(manifest.lines.map((line) => line.itemName)).toEqual(["Widget", "Gadget"]);
  });

  it("keeps the customer id when master data is missing", () => {
    const manifest = buildHandover(shipment, { customerId, customer: null, warehouse: null });

    expect(manifest.recipient).toEqual({
      id: customerId,
      name: null,
      contactName: null,
      contactPhone: null,
      city: null,
    });
    expect(manifest.warehouse).toBeNull();
  });
});

describe("handoverCsv", () => {
  function manifestWith(lines: ShipmentDetail["lines"], name = "Plain"): HandoverManifest {
    return buildHandover(
      { ...shipment, lines },
      { customerId, customer: { ...customer, name }, warehouse },
    );
  }

  it("writes a header and one row per line", () => {
    const csv = handoverCsv(manifestWith(shipment.lines));
    const rows = csv.split("\r\n");

    expect(rows).toHaveLength(3);
    expect(rows[0]).toBe(
      "shipmentId,orderId,waybillNo,status,customerName,contactName,contactPhone,city,warehouseName,itemName,quantity,pickedQuantity,packedQuantity",
    );
    expect(rows[1]?.split(",").slice(-5)).toEqual(["Shanghai DC", "Widget", "5", "5", "3"]);
  });

  it("escapes commas, quotes, carriage returns and newlines", () => {
    const csv = handoverCsv(
      manifestWith(
        [
          {
            id: lineId,
            shipmentId,
            orderLineId: null,
            itemId,
            itemName: 'Bolt, 10mm "heavy"\r\nsecond line',
            quantity: 1,
            pickedQuantity: 1,
            packedQuantity: 0,
          },
        ],
        'ACME, "North" Ltd',
      ),
    );

    expect(csv).toContain('"ACME, ""North"" Ltd"');
    expect(csv).toContain('"Bolt, 10mm ""heavy""\r\nsecond line"');
  });

  it("neutralises spreadsheet formulas", () => {
    const csv = handoverCsv(
      manifestWith(
        [
          {
            id: lineId,
            shipmentId,
            orderLineId: null,
            itemId,
            itemName: '=HYPERLINK("http://evil")',
            quantity: 1,
            pickedQuantity: 1,
            packedQuantity: 1,
          },
          {
            id: "44444444-4444-4444-8444-444444444444",
            shipmentId,
            orderLineId: null,
            itemId,
            itemName: " @SUM(A1)",
            quantity: 1,
            pickedQuantity: 0,
            packedQuantity: 0,
          },
        ],
        "=ACME",
      ),
    );

    expect(csv).toContain("'=ACME");
    expect(csv).toContain('"\'=HYPERLINK(""http://evil"")"');
    expect(csv).toContain("'+86 138");
    expect(csv).toContain("' @SUM(A1)");
  });

  it("keeps one shipment row when there are no lines", () => {
    const csv = handoverCsv(manifestWith([]));
    const rows = csv.split("\r\n");

    expect(rows).toHaveLength(2);
    expect(rows[1]?.split(",").slice(-5)).toEqual(["Shanghai DC", "", "", "", ""]);
  });
});
