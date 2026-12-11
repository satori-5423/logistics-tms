import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { toIso } from "./dates.ts";

/**
 * Stock unit cost (minor currency units) and read-only stock valuation report.
 * Costs are stored per stock row; valuation multiplies on-hand quantity by the
 * unit cost and groups known values by currency.
 */

export const StockCostCurrencySchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{3}$/, "currency must be a three-letter uppercase code"));

export const SetStockCostInputSchema = z.object({
  unitCost: z.number().int().min(0).max(2147483647),
  currency: StockCostCurrencySchema,
});
export type SetStockCostInput = z.infer<typeof SetStockCostInputSchema>;

export const StockValuationQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  itemId: z.string().uuid().optional(),
});
export type StockValuationQuery = z.infer<typeof StockValuationQuerySchema>;

export interface StockCost {
  stockId: string;
  warehouseId: string;
  itemId: string;
  unitCost: number;
  currency: string;
  updatedAt: string;
}

export interface StockValuationItem {
  stockId: string;
  warehouseId: string;
  itemId: string;
  batch: string;
  qtyOnHand: number;
  qtyAllocated: number;
  unitCost: number | null;
  currency: string | null;
  value: number | null;
}

export interface StockValuationCurrencyTotal {
  currency: string;
  value: number;
}

export interface StockValuationUnvalued {
  stockCount: number;
  qtyOnHand: number;
}

export interface StockValuationReport {
  items: StockValuationItem[];
  totals: StockValuationCurrencyTotal[];
  unvalued: StockValuationUnvalued;
}

interface StockCostRow {
  stock_id: string;
  warehouse_id: string;
  item_id: string;
  unit_cost: number;
  currency: string;
  updated_at: Date | string;
}

interface ValuationRow {
  stock_id: string;
  warehouse_id: string;
  item_id: string;
  batch: string;
  qty_on_hand: number;
  qty_allocated: number;
  unit_cost: number | null;
  currency: string | null;
}

function mapCost(row: StockCostRow): StockCost {
  return {
    stockId: row.stock_id,
    warehouseId: row.warehouse_id,
    itemId: row.item_id,
    unitCost: row.unit_cost,
    currency: row.currency.trim(),
    updatedAt: toIso(row.updated_at),
  };
}

export class StockCostService {
  constructor(private readonly db: Db) {}

  async setCost(
    tenantId: string,
    stockId: string,
    input: SetStockCostInput,
    updatedBy: string,
  ): Promise<StockCost> {
    const { rows } = await this.db.query<StockCostRow>(
      `insert into inbound.stock_cost
         (stock_id, tenant_id, warehouse_id, item_id, unit_cost, currency, updated_by)
       select s.id, s.tenant_id, s.warehouse_id, s.item_id, $3, $4, $5
         from inbound.stock s
        where s.tenant_id = $1 and s.id = $2
       on conflict (stock_id) do update
          set unit_cost = excluded.unit_cost,
              currency = excluded.currency,
              updated_by = excluded.updated_by,
              warehouse_id = excluded.warehouse_id,
              item_id = excluded.item_id,
              updated_at = now()
       returning stock_id, warehouse_id, item_id, unit_cost, currency, updated_at`,
      [tenantId, stockId, input.unitCost, input.currency, updatedBy],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "stock not found", { stockId });
    return mapCost(row);
  }

  async valuation(tenantId: string, query: StockValuationQuery): Promise<StockValuationReport> {
    const { rows } = await this.db.query<ValuationRow>(
      `select s.id as stock_id,
              s.warehouse_id,
              s.item_id,
              s.batch,
              s.qty_on_hand,
              s.qty_allocated,
              c.unit_cost,
              c.currency
         from inbound.stock s
         left join inbound.stock_cost c
           on c.stock_id = s.id
          and c.tenant_id = s.tenant_id
        where s.tenant_id = $1
          and ($2::uuid is null or s.warehouse_id = $2)
          and ($3::uuid is null or s.item_id = $3)
        order by s.warehouse_id asc, s.item_id asc, s.batch asc, s.id asc`,
      [tenantId, query.warehouseId ?? null, query.itemId ?? null],
    );

    const items: StockValuationItem[] = rows.map((row) => {
      const unitCost = row.unit_cost === null ? null : Number(row.unit_cost);
      const currency = row.currency === null ? null : row.currency.trim();
      const qtyOnHand = Number(row.qty_on_hand);
      return {
        stockId: row.stock_id,
        warehouseId: row.warehouse_id,
        itemId: row.item_id,
        batch: row.batch,
        qtyOnHand,
        qtyAllocated: Number(row.qty_allocated),
        unitCost,
        currency,
        value: unitCost === null ? null : qtyOnHand * unitCost,
      };
    });

    const valueByCurrency = new Map<string, number>();
    let unvaluedStockCount = 0;
    let unvaluedQtyOnHand = 0;
    for (const item of items) {
      if (item.currency === null || item.value === null) {
        unvaluedStockCount += 1;
        unvaluedQtyOnHand += item.qtyOnHand;
        continue;
      }
      valueByCurrency.set(item.currency, (valueByCurrency.get(item.currency) ?? 0) + item.value);
    }
    const totals = [...valueByCurrency.entries()]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([currency, value]) => ({ currency, value }));

    return {
      items,
      totals,
      unvalued: { stockCount: unvaluedStockCount, qtyOnHand: unvaluedQtyOnHand },
    };
  }
}
