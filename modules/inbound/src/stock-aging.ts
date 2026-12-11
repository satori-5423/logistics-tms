import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { toIso, dateOnly } from "./dates.ts";

/**
 * Stock aging report grouped by warehouse, item and lot.
 *
 * Age is measured in natural days in Asia/Shanghai between the receipt
 * timestamp and `asOf`. Expired lots are flagged separately but still counted
 * in their age bucket.
 */

export const AGING_BUCKETS = ["0-30", "31-60", "61-90", "90+"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/** 90+ means strictly more than 90 days; 0-30 includes negative ages. */
export function bucketForAgeDays(ageDays: number): AgingBucket {
  if (ageDays <= 30) return "0-30";
  if (ageDays <= 60) return "31-60";
  if (ageDays <= 90) return "61-90";
  return "90+";
}

export const StockAgingQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  asOf: z.string().datetime({ offset: true }).optional(),
});
export type StockAgingQuery = z.infer<typeof StockAgingQuerySchema>;

export interface StockAgingFilter {
  warehouseId?: string;
  asOf: Date;
}

export interface StockAgingItem {
  stockId: string;
  itemId: string;
  itemName: string;
  warehouseId: string;
  batch: string | null;
  expiryDate: string | null;
  qtyOnHand: number;
  qtyAllocated: number;
  available: number;
  ageDays: number;
  bucket: AgingBucket;
  expired: boolean;
}

export interface StockAgingBucketSummary {
  bucket: AgingBucket;
  qtyOnHand: number;
  available: number;
}

export interface StockAgingReport {
  asOf: string;
  items: StockAgingItem[];
  summary: StockAgingBucketSummary[];
}

interface StockAgingRow {
  id: string;
  warehouse_id: string;
  item_id: string;
  batch: string;
  expiry_date: Date | string | null;
  qty_on_hand: number;
  qty_allocated: number;
  age_days: number | string;
  expired: boolean;
  qty_held: number | string;
}

export class StockAgingService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async report(tenantId: string, filter: StockAgingFilter): Promise<StockAgingReport> {
    const { rows } = await this.db.query<StockAgingRow>(
      `select id, warehouse_id, item_id, batch, expiry_date, qty_on_hand, qty_allocated,
              coalesce(h.held, 0)::int as qty_held,
              greatest(
                0,
                (($2::timestamptz at time zone 'Asia/Shanghai')::date
                  - (created_at at time zone 'Asia/Shanghai')::date)
              )::int as age_days,
              (expiry_date is not null
                and expiry_date < (($2::timestamptz at time zone 'Asia/Shanghai')::date)) as expired
         from inbound.stock
         left join (
           select stock_id, sum(quantity)::int as held
             from inbound.stock_hold
            where tenant_id = $1 and status = 'ACTIVE'
            group by stock_id
         ) h on h.stock_id = inbound.stock.id
        where tenant_id = $1
          and ($3::uuid is null or warehouse_id = $3)
        order by created_at asc, id asc
        limit 1000`,
      [tenantId, filter.asOf, filter.warehouseId ?? null],
    );

    const names =
      rows.length > 0
        ? await this.itemNames(tenantId, [...new Set(rows.map((row) => row.item_id))])
        : new Map<string, string>();

    const items: StockAgingItem[] = rows.map((row) => {
      const qtyOnHand = Number(row.qty_on_hand);
      const qtyAllocated = Number(row.qty_allocated);
      const qtyHeld = Number(row.qty_held);
      const ageDays = Number(row.age_days);
      return {
        stockId: row.id,
        itemId: row.item_id,
        itemName: names.get(row.item_id) ?? row.item_id,
        warehouseId: row.warehouse_id,
        batch: row.batch === "" ? null : row.batch,
        expiryDate: dateOnly(row.expiry_date),
        qtyOnHand,
        qtyAllocated,
        available: qtyOnHand - qtyAllocated - qtyHeld,
        ageDays,
        bucket: bucketForAgeDays(ageDays),
        expired: row.expired,
      };
    });

    const summary: StockAgingBucketSummary[] = AGING_BUCKETS.map((bucket) => ({
      bucket,
      qtyOnHand: 0,
      available: 0,
    }));
    const byBucket = new Map(summary.map((entry) => [entry.bucket, entry]));
    for (const item of items) {
      const entry = byBucket.get(item.bucket)!;
      entry.qtyOnHand += item.qtyOnHand;
      entry.available += item.available;
    }

    return { asOf: toIso(filter.asOf), items, summary };
  }
}
