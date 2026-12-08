import { randomUUID } from "node:crypto";
import type {
  CreateShipmentInput,
  Db,
  OutboundPort,
  Shipment,
  ShipmentDetail,
  ShipmentLine,
  ShipmentLineInput,
  ShipmentLineQuantityInput,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";

interface ShipmentRow {
  id: string;
  order_id: string;
  warehouse_id: string;
  status: Shipment["status"];
  waybill_no: string | null;
  created_at: Date | string;
}

interface LineRow {
  id: string;
  shipment_id: string;
  order_line_id: string | null;
  item_id: string;
  item_name: string;
  quantity: number;
  picked_quantity: number;
  packed_quantity: number;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapShipment(row: ShipmentRow): Shipment {
  return {
    id: row.id,
    orderId: row.order_id,
    warehouseId: row.warehouse_id,
    status: row.status,
    waybillNo: row.waybill_no,
    createdAt: iso(row.created_at),
  };
}

function mapLine(row: LineRow): ShipmentLine {
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    orderLineId: row.order_line_id,
    itemId: row.item_id,
    itemName: row.item_name,
    quantity: row.quantity,
    pickedQuantity: row.picked_quantity,
    packedQuantity: row.packed_quantity,
  };
}

export class ShipmentService implements OutboundPort {
  constructor(private readonly db: Db) {}

  async createShipment(input: CreateShipmentInput): Promise<Shipment> {
    return withTransaction(this.db, async (client) => {
      const { rows } = await client.query<ShipmentRow>(
        `insert into outbound.shipment (id, tenant_id, order_id, warehouse_id, status)
         values ($1, $2, $3, $4, 'CREATED')
         on conflict (tenant_id, order_id) do update set warehouse_id = excluded.warehouse_id
         returning *`,
        [randomUUID(), input.tenantId, input.orderId, input.warehouseId],
      );
      const shipment = mapShipment(rows[0]!);
      if (input.lines && input.lines.length > 0) {
        await this.replaceLines(client, input.tenantId, shipment.id, input.lines);
      }
      return shipment;
    });
  }

  async getShipment(tenantId: string, shipmentId: string): Promise<ShipmentDetail | null> {
    const { rows } = await this.db.query<ShipmentRow>(
      `select * from outbound.shipment where tenant_id = $1 and id = $2`,
      [tenantId, shipmentId],
    );
    const row = rows[0];
    if (!row) return null;
    const lines = await this.listLines(tenantId, shipmentId);
    return { ...mapShipment(row), lines };
  }

  async listLines(tenantId: string, shipmentId: string): Promise<ShipmentLine[]> {
    const { rows } = await this.db.query<LineRow>(
      `select * from outbound.shipment_line
        where tenant_id = $1 and shipment_id = $2
        order by created_at asc, item_name asc`,
      [tenantId, shipmentId],
    );
    return rows.map(mapLine);
  }

  async setShipmentLines(
    tenantId: string,
    shipmentId: string,
    lines: ShipmentLineInput[],
  ): Promise<ShipmentDetail> {
    return withTransaction(this.db, async (client) => {
      const shipment = await this.lockShipment(client, tenantId, shipmentId);
      if (shipment.status !== "CREATED") {
        throw new AppError("CONFLICT", `cannot change lines of a shipment in status ${shipment.status}`);
      }
      await this.replaceLines(client, tenantId, shipmentId, lines);
      return this.detail(client, tenantId, shipmentId);
    });
  }

  async confirmPick(
    tenantId: string,
    shipmentId: string,
    lines: ShipmentLineQuantityInput[],
  ): Promise<ShipmentDetail> {
    return withTransaction(this.db, async (client) => {
      const shipment = await this.lockShipment(client, tenantId, shipmentId);
      if (shipment.status !== "CREATED" && shipment.status !== "PICKED") {
        throw new AppError("CONFLICT", `cannot confirm picking in status ${shipment.status}`);
      }
      const existing = await this.linesOf(client, tenantId, shipmentId);
      if (existing.length === 0) {
        throw new AppError("CONFLICT", "shipment has no lines to pick");
      }
      const byId = new Map(existing.map((line) => [line.id, line]));
      for (const entry of lines) {
        const line = byId.get(entry.lineId);
        if (!line) throw new AppError("NOT_FOUND", `shipment line not found: ${entry.lineId}`);
        if (entry.quantity > line.quantity) {
          throw new AppError("UNPROCESSABLE", `picked quantity exceeds ordered quantity for line ${entry.lineId}`);
        }
        await client.query(
          `update outbound.shipment_line set picked_quantity = $3 where tenant_id = $1 and id = $2`,
          [tenantId, entry.lineId, entry.quantity],
        );
      }
      const refreshed = await this.linesOf(client, tenantId, shipmentId);
      const fullyPicked = refreshed.every((line) => line.picked_quantity >= line.quantity);
      if (fullyPicked && shipment.status === "CREATED") {
        await client.query(
          `update outbound.shipment set status = 'PICKED' where tenant_id = $1 and id = $2`,
          [tenantId, shipmentId],
        );
      }
      return this.detail(client, tenantId, shipmentId);
    });
  }

  async confirmPack(
    tenantId: string,
    shipmentId: string,
    lines: ShipmentLineQuantityInput[],
  ): Promise<ShipmentDetail> {
    return withTransaction(this.db, async (client) => {
      const shipment = await this.lockShipment(client, tenantId, shipmentId);
      if (shipment.status !== "PICKED") {
        throw new AppError("CONFLICT", `cannot confirm packing in status ${shipment.status}`);
      }
      const existing = await this.linesOf(client, tenantId, shipmentId);
      const byId = new Map(existing.map((line) => [line.id, line]));
      for (const entry of lines) {
        const line = byId.get(entry.lineId);
        if (!line) throw new AppError("NOT_FOUND", `shipment line not found: ${entry.lineId}`);
        if (entry.quantity > line.picked_quantity) {
          throw new AppError("UNPROCESSABLE", `packed quantity exceeds picked quantity for line ${entry.lineId}`);
        }
        await client.query(
          `update outbound.shipment_line set packed_quantity = $3 where tenant_id = $1 and id = $2`,
          [tenantId, entry.lineId, entry.quantity],
        );
      }
      return this.detail(client, tenantId, shipmentId);
    });
  }

  async markDispatched(tenantId: string, shipmentId: string): Promise<void> {
    await withTransaction(this.db, async (client) => {
      const shipment = await this.lockShipment(client, tenantId, shipmentId);
      const lines = await this.linesOf(client, tenantId, shipmentId);
      if (lines.length > 0) {
        if (shipment.status !== "PICKED") {
          throw new AppError("CONFLICT", `cannot dispatch a shipment in status ${shipment.status}`);
        }
        const packed = lines.every((line) => line.packed_quantity >= line.quantity);
        if (!packed) throw new AppError("CONFLICT", "shipment has unpacked lines");
      }
      await client.query(
        `update outbound.shipment set status = 'DISPATCHED' where tenant_id = $1 and id = $2`,
        [tenantId, shipmentId],
      );
    });
  }

  async markDelivered(tenantId: string, shipmentId: string): Promise<void> {
    await this.db.query(
      `update outbound.shipment set status = 'DELIVERED' where tenant_id = $1 and id = $2`,
      [tenantId, shipmentId],
    );
  }

  async list(tenantId: string): Promise<Shipment[]> {
    const { rows } = await this.db.query<ShipmentRow>(
      `select * from outbound.shipment where tenant_id = $1 order by created_at desc limit 200`,
      [tenantId],
    );
    return rows.map(mapShipment);
  }

  private async lockShipment(client: Db, tenantId: string, shipmentId: string): Promise<ShipmentRow> {
    const { rows } = await client.query<ShipmentRow>(
      `select * from outbound.shipment where tenant_id = $1 and id = $2 for update`,
      [tenantId, shipmentId],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "shipment not found");
    return row;
  }

  private async linesOf(client: Db, tenantId: string, shipmentId: string): Promise<LineRow[]> {
    const { rows } = await client.query<LineRow>(
      `select * from outbound.shipment_line
        where tenant_id = $1 and shipment_id = $2
        order by created_at asc, item_name asc`,
      [tenantId, shipmentId],
    );
    return rows;
  }

  private async detail(client: Db, tenantId: string, shipmentId: string): Promise<ShipmentDetail> {
    const { rows } = await client.query<ShipmentRow>(
      `select * from outbound.shipment where tenant_id = $1 and id = $2`,
      [tenantId, shipmentId],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "shipment not found");
    const lines = await this.linesOf(client, tenantId, shipmentId);
    return { ...mapShipment(row), lines: lines.map(mapLine) };
  }

  private async replaceLines(
    client: Db,
    tenantId: string,
    shipmentId: string,
    lines: ShipmentLineInput[],
  ): Promise<void> {
    await client.query(`delete from outbound.shipment_line where tenant_id = $1 and shipment_id = $2`, [
      tenantId,
      shipmentId,
    ]);
    for (const line of lines) {
      await client.query(
        `insert into outbound.shipment_line
           (id, tenant_id, shipment_id, order_line_id, item_id, item_name, quantity)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          randomUUID(),
          tenantId,
          shipmentId,
          line.orderLineId ?? null,
          line.itemId,
          line.itemName,
          line.quantity,
        ],
      );
    }
  }
}
