import type { Customer, ShipmentDetail, ShipmentStatus, Warehouse } from "@logistics/contracts";

/** Party printed on a handover manifest. Customer data is optional because
 * outbound only stores ids and resolves the rest through ports. */
export interface HandoverParty {
  id: string | null;
  name: string | null;
  contactName: string | null;
  contactPhone: string | null;
  city: string | null;
}

export interface HandoverWarehouse {
  id: string;
  code: string;
  name: string;
  city: string;
  address: string | null;
}

export interface HandoverLine {
  lineId: string;
  itemId: string;
  itemName: string;
  quantity: number;
  pickedQuantity: number;
  packedQuantity: number;
}

export interface HandoverTotals {
  lineCount: number;
  quantity: number;
  pickedQuantity: number;
  packedQuantity: number;
}

/** JSON handover manifest: everything a driver needs when taking over a
 * shipment, without printing a carrier label. */
export interface HandoverManifest {
  shipmentId: string;
  orderId: string;
  waybillNo: string | null;
  status: ShipmentStatus;
  createdAt: string;
  recipient: HandoverParty;
  warehouse: HandoverWarehouse | null;
  lines: HandoverLine[];
  totals: HandoverTotals;
}

export interface HandoverParties {
  customerId: string | null;
  customer: Customer | null;
  warehouse: Warehouse | null;
}

export function buildHandover(shipment: ShipmentDetail, parties: HandoverParties): HandoverManifest {
  const lines: HandoverLine[] = shipment.lines.map((line) => ({
    lineId: line.id,
    itemId: line.itemId,
    itemName: line.itemName,
    quantity: line.quantity,
    pickedQuantity: line.pickedQuantity,
    packedQuantity: line.packedQuantity,
  }));

  return {
    shipmentId: shipment.id,
    orderId: shipment.orderId,
    waybillNo: shipment.waybillNo,
    status: shipment.status,
    createdAt: shipment.createdAt,
    recipient: {
      id: parties.customer?.id ?? parties.customerId,
      name: parties.customer?.name ?? null,
      contactName: parties.customer?.contactName ?? null,
      contactPhone: parties.customer?.contactPhone ?? null,
      city: parties.customer?.city ?? null,
    },
    warehouse: parties.warehouse
      ? {
          id: parties.warehouse.id,
          code: parties.warehouse.code,
          name: parties.warehouse.name,
          city: parties.warehouse.city,
          address: parties.warehouse.address,
        }
      : null,
    lines,
    totals: {
      lineCount: lines.length,
      quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
      pickedQuantity: lines.reduce((sum, line) => sum + line.pickedQuantity, 0),
      packedQuantity: lines.reduce((sum, line) => sum + line.packedQuantity, 0),
    },
  };
}

const CSV_COLUMNS = [
  "shipmentId",
  "orderId",
  "waybillNo",
  "status",
  "customerName",
  "contactName",
  "contactPhone",
  "city",
  "warehouseName",
  "itemName",
  "quantity",
  "pickedQuantity",
  "packedQuantity",
] as const;

function cell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  // Spreadsheet tools execute values that start with these characters as
  // formulas; prefixing with an apostrophe keeps handover data inert.
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function row(values: unknown[]): string {
  return values.map(cell).join(",");
}

/**
 * One CSV row per shipment line, repeating the shipment and recipient fields so
 * the file can be filtered and printed directly from a spreadsheet. A shipment
 * without lines still produces one row so the handover is not empty.
 */
export function handoverCsv(manifest: HandoverManifest): string {
  const lines: Array<HandoverLine | null> = manifest.lines.length > 0 ? manifest.lines : [null];
  const rows = lines.map((line) =>
    row([
      manifest.shipmentId,
      manifest.orderId,
      manifest.waybillNo,
      manifest.status,
      manifest.recipient.name,
      manifest.recipient.contactName,
      manifest.recipient.contactPhone,
      manifest.recipient.city,
      manifest.warehouse?.name ?? null,
      line?.itemName ?? null,
      line?.quantity ?? null,
      line?.pickedQuantity ?? null,
      line?.packedQuantity ?? null,
    ]),
  );
  return [CSV_COLUMNS.join(","), ...rows].join("\r\n");
}
