import { randomUUID } from "node:crypto";
import type { CreateShipmentInput, Db, OutboundPort, Shipment } from "@logistics/contracts";

interface ShipmentRow {
  id: string;
  order_id: string;
  warehouse_id: string;
  status: Shipment["status"];
  waybill_no: string | null;
  created_at: Date | string;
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

export class ShipmentService implements OutboundPort {
  constructor(private readonly db: Db) {}

  async createShipment(input: CreateShipmentInput): Promise<Shipment> {
    const { rows } = await this.db.query<ShipmentRow>(
      `insert into outbound.shipment (id, tenant_id, order_id, warehouse_id, status)
       values ($1, $2, $3, $4, 'CREATED')
       on conflict (tenant_id, order_id) do update set warehouse_id = excluded.warehouse_id
       returning *`,
      [randomUUID(), input.tenantId, input.orderId, input.warehouseId],
    );
    return mapShipment(rows[0]!);
  }

  async markDispatched(tenantId: string, shipmentId: string): Promise<void> {
    await this.db.query(
      `update outbound.shipment set status = 'DISPATCHED' where tenant_id = $1 and id = $2`,
      [tenantId, shipmentId],
    );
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
}
