import { randomUUID } from "node:crypto";
import type { Db, ShipmentStatus } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";

export const PICK_WAVE_STATUSES = ["OPEN", "PICKING", "COMPLETED", "CANCELLED"] as const;
export type PickWaveStatus = (typeof PICK_WAVE_STATUSES)[number];

export interface PickWave {
  id: string;
  warehouseId: string;
  status: PickWaveStatus;
  shipmentCount: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
}

export interface PickWaveShipment {
  id: string;
  orderId: string;
  waybillNo: string | null;
  status: ShipmentStatus;
  lineCount: number;
  quantity: number;
  pickedQuantity: number;
  packedQuantity: number;
}

export interface PickWaveItem {
  itemId: string;
  itemName: string;
  quantity: number;
  pickedQuantity: number;
  packedQuantity: number;
}

export interface PickWaveDetail extends PickWave {
  shipments: PickWaveShipment[];
  items: PickWaveItem[];
}

export interface CreatePickWaveInput {
  warehouseId: string;
  shipmentIds: string[];
}

export interface PickWaveFilter {
  status?: PickWaveStatus;
  warehouseId?: string;
}

interface WaveRow {
  id: string;
  warehouse_id: string;
  status: PickWaveStatus;
  shipment_count: number | string;
  created_at: Date | string;
  started_at: Date | string | null;
  completed_at: Date | string | null;
  cancelled_at: Date | string | null;
}

interface ShipmentRow {
  id: string;
  warehouse_id: string;
  status: ShipmentStatus;
}

interface WaveShipmentRow {
  id: string;
  order_id: string;
  waybill_no: string | null;
  status: ShipmentStatus;
  line_count: number | string;
  quantity: number | string;
  picked_quantity: number | string;
  packed_quantity: number | string;
}

interface WaveItemRow {
  item_id: string;
  item_name: string;
  quantity: number | string;
  picked_quantity: number | string;
  packed_quantity: number | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

function count(value: number | string | undefined): number {
  return Number(value ?? 0);
}

function mapWave(row: WaveRow): PickWave {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    status: row.status,
    shipmentCount: count(row.shipment_count),
    createdAt: iso(row.created_at),
    startedAt: isoOrNull(row.started_at),
    completedAt: isoOrNull(row.completed_at),
    cancelledAt: isoOrNull(row.cancelled_at),
  };
}

function mapWaveShipment(row: WaveShipmentRow): PickWaveShipment {
  return {
    id: row.id,
    orderId: row.order_id,
    waybillNo: row.waybill_no,
    status: row.status,
    lineCount: count(row.line_count),
    quantity: count(row.quantity),
    pickedQuantity: count(row.picked_quantity),
    packedQuantity: count(row.packed_quantity),
  };
}

function mapWaveItem(row: WaveItemRow): PickWaveItem {
  return {
    itemId: row.item_id,
    itemName: row.item_name,
    quantity: count(row.quantity),
    pickedQuantity: count(row.picked_quantity),
    packedQuantity: count(row.packed_quantity),
  };
}

/**
 * Pick waves group CREATED shipments of one warehouse. A shipment may only be
 * in one OPEN or PICKING wave at a time; cancelling a wave releases it without
 * deleting the historical membership rows.
 */
export class PickWaveService {
  constructor(private readonly db: Db) {}

  async list(tenantId: string, filter: PickWaveFilter = {}): Promise<PickWave[]> {
    const { rows } = await this.db.query<WaveRow>(
      `select w.*,
              (select count(*)::int
                 from outbound.pick_wave_shipment ws
                where ws.wave_id = w.id) as shipment_count
         from outbound.pick_wave w
        where w.tenant_id = $1
          and ($2 = '' or w.status = $2)
          and ($3::uuid is null or w.warehouse_id = $3)
        order by w.created_at desc
        limit 200`,
      [tenantId, filter.status ?? "", filter.warehouseId ?? null],
    );
    return rows.map(mapWave);
  }

  async get(tenantId: string, waveId: string): Promise<PickWaveDetail | null> {
    return this.detail(this.db, tenantId, waveId);
  }

  async create(tenantId: string, input: CreatePickWaveInput): Promise<PickWaveDetail> {
    const shipmentIds = [...new Set(input.shipmentIds)];
    if (shipmentIds.length === 0) {
      throw new AppError("VALIDATION_FAILED", "at least one shipment is required");
    }

    return withTransaction(this.db, async (client) => {
      // Lock the shipments in id order so concurrent wave creation serialises.
      const { rows } = await client.query<ShipmentRow>(
        `select id, warehouse_id, status
           from outbound.shipment
          where tenant_id = $1 and id = any($2::uuid[])
          order by id
            for update`,
        [tenantId, shipmentIds],
      );
      if (rows.length !== shipmentIds.length) {
        throw new AppError("NOT_FOUND", "shipment not found");
      }
      for (const row of rows) {
        if (row.warehouse_id !== input.warehouseId) {
          throw new AppError("CONFLICT", `shipment ${row.id} belongs to another warehouse`);
        }
        if (row.status !== "CREATED") {
          throw new AppError("CONFLICT", `shipment ${row.id} is not CREATED`);
        }
      }

      const { rows: active } = await client.query<{ shipment_id: string }>(
        `select ws.shipment_id
           from outbound.pick_wave_shipment ws
           join outbound.pick_wave w on w.id = ws.wave_id
          where w.tenant_id = $1
            and w.status in ('OPEN', 'PICKING')
            and ws.shipment_id = any($2::uuid[])`,
        [tenantId, shipmentIds],
      );
      if (active.length > 0) {
        throw new AppError(
          "CONFLICT",
          `shipment already in an active pick wave: ${active[0]!.shipment_id}`,
        );
      }

      const waveId = randomUUID();
      await client.query(
        `insert into outbound.pick_wave (id, tenant_id, warehouse_id, status)
         values ($1, $2, $3, 'OPEN')`,
        [waveId, tenantId, input.warehouseId],
      );
      for (const shipmentId of shipmentIds) {
        await client.query(
          `insert into outbound.pick_wave_shipment (wave_id, shipment_id) values ($1, $2)`,
          [waveId, shipmentId],
        );
      }
      const detail = await this.detail(client, tenantId, waveId);
      if (!detail) throw new AppError("INTERNAL", "pick wave disappeared after creation");
      return detail;
    });
  }

  async start(tenantId: string, waveId: string): Promise<PickWaveDetail> {
    return withTransaction(this.db, async (client) => {
      const wave = await this.lockWave(client, tenantId, waveId);
      if (wave.status !== "OPEN") {
        throw new AppError("CONFLICT", `cannot start a pick wave in status ${wave.status}`);
      }
      await client.query(
        `update outbound.pick_wave
            set status = 'PICKING', started_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, waveId],
      );
      return this.requireDetail(client, tenantId, waveId);
    });
  }

  async complete(tenantId: string, waveId: string): Promise<PickWaveDetail> {
    return withTransaction(this.db, async (client) => {
      const wave = await this.lockWave(client, tenantId, waveId);
      if (wave.status !== "PICKING") {
        throw new AppError("CONFLICT", `cannot complete a pick wave in status ${wave.status}`);
      }
      await client.query(
        `update outbound.pick_wave
            set status = 'COMPLETED', completed_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, waveId],
      );
      return this.requireDetail(client, tenantId, waveId);
    });
  }

  async cancel(tenantId: string, waveId: string): Promise<PickWaveDetail> {
    return withTransaction(this.db, async (client) => {
      const wave = await this.lockWave(client, tenantId, waveId);
      if (wave.status !== "OPEN" && wave.status !== "PICKING") {
        throw new AppError("CONFLICT", `cannot cancel a pick wave in status ${wave.status}`);
      }
      await client.query(
        `update outbound.pick_wave
            set status = 'CANCELLED', cancelled_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, waveId],
      );
      return this.requireDetail(client, tenantId, waveId);
    });
  }

  private async lockWave(client: Db, tenantId: string, waveId: string): Promise<WaveRow> {
    const { rows } = await client.query<WaveRow>(
      `select * from outbound.pick_wave where tenant_id = $1 and id = $2 for update`,
      [tenantId, waveId],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "pick wave not found");
    return row;
  }

  private async requireDetail(client: Db, tenantId: string, waveId: string): Promise<PickWaveDetail> {
    const detail = await this.detail(client, tenantId, waveId);
    if (!detail) throw new AppError("NOT_FOUND", "pick wave not found");
    return detail;
  }

  private async detail(client: Db, tenantId: string, waveId: string): Promise<PickWaveDetail | null> {
    const { rows } = await client.query<WaveRow>(
      `select w.*,
              (select count(*)::int
                 from outbound.pick_wave_shipment ws
                where ws.wave_id = w.id) as shipment_count
         from outbound.pick_wave w
        where w.tenant_id = $1 and w.id = $2`,
      [tenantId, waveId],
    );
    const row = rows[0];
    if (!row) return null;

    const { rows: shipmentRows } = await client.query<WaveShipmentRow>(
      `select s.id,
              s.order_id,
              s.waybill_no,
              s.status,
              count(l.id)::int as line_count,
              coalesce(sum(l.quantity), 0)::int as quantity,
              coalesce(sum(l.picked_quantity), 0)::int as picked_quantity,
              coalesce(sum(l.packed_quantity), 0)::int as packed_quantity
         from outbound.pick_wave_shipment ws
         join outbound.shipment s
           on s.id = ws.shipment_id and s.tenant_id = $1
         left join outbound.shipment_line l
           on l.shipment_id = s.id and l.tenant_id = $1
        where ws.wave_id = $2
        group by s.id
        order by s.created_at asc, s.id asc`,
      [tenantId, waveId],
    );

    const { rows: itemRows } = await client.query<WaveItemRow>(
      `select l.item_id,
              max(l.item_name) as item_name,
              sum(l.quantity)::int as quantity,
              sum(l.picked_quantity)::int as picked_quantity,
              sum(l.packed_quantity)::int as packed_quantity
         from outbound.pick_wave_shipment ws
         join outbound.shipment_line l
           on l.shipment_id = ws.shipment_id and l.tenant_id = $1
        where ws.wave_id = $2
        group by l.item_id
        order by max(l.item_name) asc, l.item_id asc`,
      [tenantId, waveId],
    );

    return {
      ...mapWave(row),
      shipments: shipmentRows.map(mapWaveShipment),
      items: itemRows.map(mapWaveItem),
    };
  }
}
