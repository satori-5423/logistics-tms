import { z } from "zod";
import type { Db } from "@logistics/contracts";

/**
 * Read-only warehouse capacity report: per-location capacity vs on-hand stock,
 * plus totals and stock that is not assigned to any location.
 */

export const WarehouseCapacityQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  zone: z.string().trim().min(1).max(64).optional(),
});
export type WarehouseCapacityQuery = z.infer<typeof WarehouseCapacityQuerySchema>;

export interface WarehouseCapacityItem {
  locationId: string;
  warehouseId: string;
  code: string;
  name: string;
  zone: string;
  active: boolean;
  capacity: number | null;
  usedUnits: number;
  remaining: number | null;
  utilization: number | null;
}

export interface WarehouseCapacityTotals {
  capacity: number;
  usedUnits: number;
  remaining: number;
  utilization: number | null;
  unassignedUnits: number;
}

export interface WarehouseCapacityReport {
  items: WarehouseCapacityItem[];
  totals: WarehouseCapacityTotals;
}

interface CapacityRow {
  location_id: string;
  warehouse_id: string;
  code: string;
  name: string;
  zone: string;
  active: boolean;
  capacity: number | null;
  used_units: number | string;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export class WarehouseCapacityService {
  constructor(private readonly db: Db) {}

  async report(tenantId: string, query: WarehouseCapacityQuery): Promise<WarehouseCapacityReport> {
    const [{ rows }, { rows: unassignedRows }] = await Promise.all([
      this.db.query<CapacityRow>(
        `select l.id as location_id,
                l.warehouse_id,
                l.code,
                l.name,
                l.zone,
                l.active,
                l.capacity,
                coalesce(sum(s.qty_on_hand), 0)::bigint as used_units
           from inbound.location l
           left join inbound.stock s
             on s.tenant_id = l.tenant_id
            and s.warehouse_id = l.warehouse_id
            and s.location_id = l.id
          where l.tenant_id = $1
            and ($2::uuid is null or l.warehouse_id = $2)
            and ($3::text is null or l.zone = $3)
          group by l.id
          order by l.warehouse_id asc, l.code asc, l.id asc`,
        [tenantId, query.warehouseId ?? null, query.zone ?? null],
      ),
      this.db.query<{ unassigned_units: number | string }>(
        `select coalesce(sum(qty_on_hand), 0)::bigint as unassigned_units
           from inbound.stock
          where tenant_id = $1
            and ($2::uuid is null or warehouse_id = $2)
            and location_id is null`,
        [tenantId, query.warehouseId ?? null],
      ),
    ]);

    const items: WarehouseCapacityItem[] = rows.map((row) => {
      const usedUnits = Number(row.used_units);
      const capacity = row.capacity === null ? null : Number(row.capacity);
      return {
        locationId: row.location_id,
        warehouseId: row.warehouse_id,
        code: row.code,
        name: row.name,
        zone: row.zone,
        active: row.active,
        capacity,
        usedUnits,
        remaining: capacity === null ? null : capacity - usedUnits,
        utilization:
          capacity === null || capacity === 0 ? null : round4(usedUnits / capacity),
      };
    });

    const capacity = items.reduce((sum, item) => sum + (item.capacity ?? 0), 0);
    const usedUnits = items.reduce((sum, item) => sum + item.usedUnits, 0);
    return {
      items,
      totals: {
        capacity,
        usedUnits,
        remaining: capacity - usedUnits,
        utilization: capacity === 0 ? null : round4(usedUnits / capacity),
        unassignedUnits: Number(unassignedRows[0]?.unassigned_units ?? 0),
      },
    };
  }
}
