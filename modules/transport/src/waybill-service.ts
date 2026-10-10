import { randomUUID } from "node:crypto";
import type { Db, EventBus, ReferencePort, TransportPort, Waybill } from "@logistics/contracts";
import { AppError, EventPayloads, formatReference } from "@logistics/contracts";

interface WaybillRow {
  id: string;
  tenant_id: string;
  waybill_no: string;
  order_id: string;
  customer_id: string;
  carrier_id: string;
  carrier_name: string;
  status: Waybill["status"];
  origin_city: string;
  destination_city: string;
  estimated_delivery: Date | string | null;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  return (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
}

export function mapWaybill(row: WaybillRow): Waybill {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    waybillNo: row.waybill_no,
    orderId: row.order_id,
    customerId: row.customer_id,
    carrierId: row.carrier_id,
    carrierName: row.carrier_name,
    status: row.status,
    originCity: row.origin_city,
    destinationCity: row.destination_city,
    estimatedDelivery: dateOnly(row.estimated_delivery),
    createdAt: iso(row.created_at),
  };
}

export class WaybillService implements TransportPort {
  constructor(
    private readonly db: Db,
    private readonly reference: ReferencePort,
    private readonly events: EventBus,
  ) {}

  async createWaybill(input: Parameters<TransportPort["createWaybill"]>[0]): Promise<Waybill> {
    const { tenantId, payload } = input;
    const { rows: existing } = await this.db.query<WaybillRow>(
      `select * from transport.waybill where tenant_id = $1 and order_id = $2`,
      [tenantId, payload.orderId],
    );
    if (existing[0]) return mapWaybill(existing[0]);

    const sequence = await this.reference.next(tenantId, "waybill");
    const waybillNo = formatReference("WB", new Date().getUTCFullYear(), sequence);
    const estimated = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    const { rows } = await this.db.query<WaybillRow>(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery)
       values ($1, $2, $3, $4, $5, $6, $7, 'CREATED', $8, $9, $10)
       on conflict (tenant_id, order_id) do nothing
       returning *`,
      [
        randomUUID(),
        tenantId,
        waybillNo,
        payload.orderId,
        payload.customerId,
        payload.carrierId ?? "00000000-0000-0000-0000-000000000000",
        payload.carrierName ?? "DEFAULT",
        payload.originCity,
        payload.destinationCity,
        estimated.toISOString().slice(0, 10),
      ],
    );
    const row = rows[0];
    if (!row) {
      const { rows: raced } = await this.db.query<WaybillRow>(
        `select * from transport.waybill where tenant_id = $1 and order_id = $2`,
        [tenantId, payload.orderId],
      );
      return mapWaybill(raced[0]!);
    }
    const waybill = mapWaybill(row);
    await this.events.publish(this.db, {
      name: "waybill.created",
      tenantId,
      payload: EventPayloads["waybill.created"].parse({
        waybillId: waybill.id,
        waybillNo: waybill.waybillNo,
        orderId: waybill.orderId,
      }),
    });
    return waybill;
  }

  async updateStatus(tenantId: string, waybillNo: string, status: Waybill["status"]): Promise<void> {
    const { rowCount } = await this.db.query(
      `update transport.waybill set status = $3 where tenant_id = $1 and waybill_no = $2`,
      [tenantId, waybillNo, status],
    );
    if (!rowCount) throw new AppError("NOT_FOUND", "waybill not found");
  }

  async getByWaybillNo(tenantId: string, waybillNo: string): Promise<Waybill | null> {
    const { rows } = await this.db.query<WaybillRow>(
      `select * from transport.waybill where tenant_id = $1 and waybill_no = $2`,
      [tenantId, waybillNo],
    );
    return rows[0] ? mapWaybill(rows[0]) : null;
  }

  async getByWaybillNoAnyTenant(waybillNo: string): Promise<Waybill | null> {
    const { rows } = await this.db.query<WaybillRow>(
      `select * from transport.waybill where waybill_no = $1`,
      [waybillNo],
    );
    return rows[0] ? mapWaybill(rows[0]) : null;
  }

  async list(tenantId: string): Promise<Waybill[]> {
    const { rows } = await this.db.query<WaybillRow>(
      `select * from transport.waybill where tenant_id = $1 order by created_at desc limit 200`,
      [tenantId],
    );
    return rows.map(mapWaybill);
  }
}
