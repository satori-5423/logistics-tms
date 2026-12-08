import { randomUUID } from "node:crypto";
import type { Db, Stock, StockCheckResult, StockLineInput, StockPort } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";

interface StockRow {
  id: string;
  warehouse_id: string;
  item_id: string;
  batch: string;
  expiry_date: Date | string | null;
  qty_on_hand: number;
  qty_allocated: number;
}

function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  return (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
}

export class StockService implements StockPort {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async receiveStock(input: {
    tenantId: string;
    warehouseId: string;
    itemId: string;
    quantity: number;
    batch?: string;
    expiryDate?: string;
  }): Promise<Stock> {
    const batch = input.batch ?? "";
    const { rows } = await this.db.query<StockRow>(
      `insert into inbound.stock
         (id, tenant_id, warehouse_id, item_id, batch, expiry_date, qty_on_hand)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (tenant_id, warehouse_id, item_id, batch)
       do update set qty_on_hand = inbound.stock.qty_on_hand + excluded.qty_on_hand,
                     expiry_date = coalesce(excluded.expiry_date, inbound.stock.expiry_date)
       returning *`,
      [
        randomUUID(),
        input.tenantId,
        input.warehouseId,
        input.itemId,
        batch,
        input.expiryDate ?? null,
        input.quantity,
      ],
    );
    const row = rows[0]!;
    const names = await this.itemNames(input.tenantId, [row.item_id]);
    return this.mapStock(row, names.get(row.item_id) ?? row.item_id);
  }

  async checkAvailability(
    tenantId: string,
    warehouseId: string,
    lines: StockLineInput[],
  ): Promise<StockCheckResult> {
    const shortages: StockCheckResult["shortages"] = [];
    for (const line of lines) {
      const { rows } = await this.db.query<{ available: string }>(
        `select coalesce(sum(qty_on_hand - qty_allocated), 0)::text as available
           from inbound.stock
          where tenant_id = $1 and warehouse_id = $2 and item_id = $3
            and ($4 = '' or batch = $4)`,
        [tenantId, warehouseId, line.itemId, line.batch ?? ""],
      );
      const available = Number(rows[0]?.available ?? 0);
      if (available < line.quantity) {
        shortages.push({ itemId: line.itemId, requested: line.quantity, available });
      }
    }
    return { ok: shortages.length === 0, shortages };
  }

  async allocate(tenantId: string, orderId: string, warehouseId: string, lines: StockLineInput[]): Promise<void> {
    await withTransaction(this.db, async (client) => {
      await this.releaseIn(client, tenantId, orderId);
      for (const line of lines) {
        const { rows } = await client.query<StockRow>(
          `select * from inbound.stock
            where tenant_id = $1 and warehouse_id = $2 and item_id = $3
              and ($4 = '' or batch = $4)
              and qty_on_hand - qty_allocated > 0
            order by expiry_date asc nulls last, created_at asc
            for update`,
          [tenantId, warehouseId, line.itemId, line.batch ?? ""],
        );
        let remaining = line.quantity;
        for (const row of rows) {
          if (remaining <= 0) break;
          const take = Math.min(remaining, row.qty_on_hand - row.qty_allocated);
          if (take <= 0) continue;
          await client.query(`update inbound.stock set qty_allocated = qty_allocated + $2 where id = $1`, [
            row.id,
            take,
          ]);
          await client.query(
            `insert into inbound.allocation (id, tenant_id, order_id, stock_id, quantity)
             values ($1, $2, $3, $4, $5)`,
            [randomUUID(), tenantId, orderId, row.id, take],
          );
          remaining -= take;
        }
        if (remaining > 0) {
          throw new AppError("UNPROCESSABLE", "insufficient stock during allocation", {
            itemId: line.itemId,
            missing: remaining,
          });
        }
      }
    });
  }

  async release(tenantId: string, orderId: string): Promise<void> {
    await withTransaction(this.db, async (client) => {
      await this.releaseIn(client, tenantId, orderId);
    });
  }

  private async releaseIn(client: Db, tenantId: string, orderId: string): Promise<void> {
    const { rows } = await client.query<{ stock_id: string; quantity: number }>(
      `select stock_id, quantity from inbound.allocation where tenant_id = $1 and order_id = $2`,
      [tenantId, orderId],
    );
    for (const row of rows) {
      await client.query(
        `update inbound.stock set qty_allocated = greatest(0, qty_allocated - $2) where id = $1`,
        [row.stock_id, row.quantity],
      );
    }
    await client.query(`delete from inbound.allocation where tenant_id = $1 and order_id = $2`, [
      tenantId,
      orderId,
    ]);
  }

  async listStock(tenantId: string, warehouseId?: string): Promise<Stock[]> {
    const { rows } = await this.db.query<StockRow>(
      `select * from inbound.stock
        where tenant_id = $1 and ($2::uuid is null or warehouse_id = $2)
        order by created_at desc limit 500`,
      [tenantId, warehouseId ?? null],
    );
    const names = await this.itemNames(
      tenantId,
      [...new Set(rows.map((r) => r.item_id))],
    );
    return rows.map((row) => this.mapStock(row, names.get(row.item_id) ?? row.item_id));
  }

  private mapStock(row: StockRow, itemName: string): Stock {
    return {
      id: row.id,
      warehouseId: row.warehouse_id,
      itemId: row.item_id,
      itemName,
      batch: row.batch === "" ? null : row.batch,
      expiryDate: dateOnly(row.expiry_date),
      qtyOnHand: row.qty_on_hand,
      qtyAllocated: row.qty_allocated,
      qtyAvailable: row.qty_on_hand - row.qty_allocated,
    };
  }
}
