import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { DateOnlySchema } from "@logistics/contracts";
import { dateOnly } from "./dates.ts";

/**
 * Warehouse inbound/outbound report from the batch movement ledger plus the
 * current weighted average dwell (days since stock created_at).
 */

export const WarehouseFlowQuerySchema = z
  .object({
    from: DateOnlySchema,
    to: DateOnlySchema,
    warehouseId: z.string().uuid().optional(),
  })
  .refine((value) => value.from <= value.to, {
    message: "from must be on or before to",
    path: ["to"],
  });
export type WarehouseFlowQuery = z.infer<typeof WarehouseFlowQuerySchema>;

export interface WarehouseFlowRow {
  date: string;
  warehouseId: string;
  inboundQuantity: number;
  outboundQuantity: number;
  netQuantity: number;
}

export interface WarehouseDwellRow {
  warehouseId: string;
  units: number;
  averageDays: number;
}

export interface WarehouseFlowReport {
  from: string;
  to: string;
  rows: WarehouseFlowRow[];
  dwell: WarehouseDwellRow[];
}

interface FlowRow {
  date: Date | string;
  warehouse_id: string;
  inbound_quantity: number | string;
  outbound_quantity: number | string;
}

interface DwellRow {
  warehouse_id: string;
  units: number | string;
  average_days: number | string | null;
}

export class WarehouseFlowService {
  constructor(private readonly db: Db) {}

  async report(tenantId: string, query: WarehouseFlowQuery): Promise<WarehouseFlowReport> {
    const [{ rows: flowRows }, { rows: dwellRows }] = await Promise.all([
      this.db.query<FlowRow>(
        `select occurred_at::date as date,
                warehouse_id,
                coalesce(sum(case when quantity > 0 then quantity else 0 end), 0)::bigint
                  as inbound_quantity,
                coalesce(sum(case when quantity < 0 then -quantity else 0 end), 0)::bigint
                  as outbound_quantity
           from inbound.batch_movement
          where tenant_id = $1
            and occurred_at::date between $2::date and $3::date
            and ($4::uuid is null or warehouse_id = $4)
          group by warehouse_id, occurred_at::date
          order by date asc, warehouse_id asc`,
        [tenantId, query.from, query.to, query.warehouseId ?? null],
      ),
      this.db.query<DwellRow>(
        `select warehouse_id,
                coalesce(sum(qty_on_hand), 0)::int as units,
                round(
                  sum(qty_on_hand * greatest(0, now()::date - created_at::date))::numeric
                  / nullif(sum(qty_on_hand), 0),
                  2
                ) as average_days
           from inbound.stock
          where tenant_id = $1
            and ($2::uuid is null or warehouse_id = $2)
          group by warehouse_id
         having sum(qty_on_hand) > 0
          order by warehouse_id asc`,
        [tenantId, query.warehouseId ?? null],
      ),
    ]);

    return {
      from: query.from,
      to: query.to,
      rows: flowRows.map((row) => {
        const inboundQuantity = Number(row.inbound_quantity);
        const outboundQuantity = Number(row.outbound_quantity);
        return {
          date: dateOnly(row.date)!,
          warehouseId: row.warehouse_id,
          inboundQuantity,
          outboundQuantity,
          netQuantity: inboundQuantity - outboundQuantity,
        };
      }),
      dwell: dwellRows.map((row) => ({
        warehouseId: row.warehouse_id,
        units: Number(row.units),
        averageDays: row.average_days === null ? 0 : Number(row.average_days),
      })),
    };
  }
}
