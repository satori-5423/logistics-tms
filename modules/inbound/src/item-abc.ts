import { z } from "zod";
import type { Db } from "@logistics/contracts";

/**
 * ABC classification by outbound quantity from the batch movement ledger.
 * A covers items until cumulative share reaches 80%, B until 95%, C the rest.
 */

export const ABC_DEFAULT_DAYS = 90;
export const ABC_MAX_DAYS = 365;

export const ItemAbcQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  /** Kept as a string so the parsed input/output types match for parseQuery. */
  days: z.string().regex(/^[1-9]\d*$/).optional(),
});
export type ItemAbcQuery = z.infer<typeof ItemAbcQuerySchema>;

export type AbcClass = "A" | "B" | "C";

export interface ItemAbcRow {
  itemId: string;
  itemName: string;
  quantity: number;
  /** Percentage of the total outbound quantity, rounded to 2 decimals. */
  share: number;
  class: AbcClass;
}

interface AbcQuantityRow {
  item_id: string;
  quantity: number | string;
}

export class ItemAbcService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async report(tenantId: string, warehouseId: string | undefined, days: number): Promise<ItemAbcRow[]> {
    const { rows } = await this.db.query<AbcQuantityRow>(
      `select item_id, sum(-quantity)::bigint as quantity
         from inbound.batch_movement
        where tenant_id = $1
          and quantity < 0
          and occurred_at >= now() - make_interval(days => $2)
          and ($3::uuid is null or warehouse_id = $3)
        group by item_id
       having sum(-quantity) > 0
        order by quantity desc, item_id asc`,
      [tenantId, days, warehouseId ?? null],
    );
    if (rows.length === 0) return [];

    const total = rows.reduce((sum, row) => sum + Number(row.quantity), 0);
    const names = await this.itemNames(tenantId, rows.map((row) => row.item_id));

    let cumulative = 0;
    return rows.map((row) => {
      const quantity = Number(row.quantity);
      const exactShare = (quantity / total) * 100;
      const abcClass: AbcClass = cumulative < 80 ? "A" : cumulative < 95 ? "B" : "C";
      cumulative += exactShare;
      return {
        itemId: row.item_id,
        itemName: names.get(row.item_id) ?? row.item_id,
        quantity,
        share: Math.round(exactShare * 100) / 100,
        class: abcClass,
      };
    });
  }
}
