import { randomUUID } from "node:crypto";
import type { Db, EventBus, TrackingEvent, TrackingPort, TransportPort } from "@logistics/contracts";
import { EventPayloads } from "@logistics/contracts";

interface TrackingRow {
  id: string;
  waybill_no: string;
  status: string;
  location: string | null;
  note: string | null;
  occurred_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapTrackingEvent(row: TrackingRow): TrackingEvent {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    status: row.status,
    location: row.location,
    note: row.note,
    occurredAt: iso(row.occurred_at),
  };
}

export class TrackingService implements TrackingPort {
  constructor(
    private readonly db: Db,
    private readonly transport: TransportPort,
    private readonly events: EventBus,
  ) {}

  async appendEvent(tenantId: string, event: Omit<TrackingEvent, "id">): Promise<TrackingEvent> {
    const { rows } = await this.db.query<TrackingRow>(
      `insert into tracking.event (id, tenant_id, waybill_no, status, location, note, occurred_at)
       values ($1, $2, $3, $4, $5, $6, $7) returning *`,
      [
        randomUUID(),
        tenantId,
        event.waybillNo,
        event.status,
        event.location,
        event.note,
        event.occurredAt,
      ],
    );
    const created = mapTrackingEvent(rows[0]!);

    const waybill = await this.transport.getByWaybillNo(tenantId, event.waybillNo);
    if (!waybill) return created;

    if (event.status === "DELIVERED") {
      await this.transport.updateStatus(tenantId, event.waybillNo, "DELIVERED");
      await this.events.publish(this.db, {
        name: "shipment.delivered",
        tenantId,
        payload: EventPayloads["shipment.delivered"].parse({
          waybillNo: event.waybillNo,
          orderId: waybill.orderId,
          customerId: waybill.customerId,
        }),
      });
    } else if (
      event.status === "PICKED_UP" ||
      event.status === "IN_TRANSIT" ||
      event.status === "OUT_FOR_DELIVERY" ||
      event.status === "EXCEPTION"
    ) {
      await this.transport.updateStatus(tenantId, event.waybillNo, event.status);
    }

    await this.events.publish(this.db, {
      name: "tracking.updated",
      tenantId,
      payload: EventPayloads["tracking.updated"].parse({
        waybillNo: event.waybillNo,
        status: event.status,
        occurredAt: created.occurredAt,
      }),
    });
    return created;
  }

  async listEvents(tenantId: string, waybillNo: string): Promise<TrackingEvent[]> {
    const { rows } = await this.db.query<TrackingRow>(
      `select * from tracking.event
        where tenant_id = $1 and waybill_no = $2
        order by occurred_at desc, created_at desc`,
      [tenantId, waybillNo],
    );
    return rows.map(mapTrackingEvent);
  }
}
