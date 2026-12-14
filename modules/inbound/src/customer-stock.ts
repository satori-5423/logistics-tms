import type { Db } from "@logistics/contracts";

/**
 * Customer-scoped stock visibility: aggregate allocated quantities per
 * (order, item, warehouse, batch) for the customer's own orders only. Stock
 * on hand that is not allocated to those orders is never exposed.
 */

export interface CustomerStockItem {
  orderId: string;
  itemId: string;
  itemName: string | null;
  warehouseId: string;
  batch: string;
  allocatedQuantity: number;
}

interface AllocationRow {
  order_id: string;
  item_id: string;
  warehouse_id: string;
  batch: string;
  allocated_quantity: number | string;
}

export class CustomerStockService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, itemIds: string[]) => Promise<Map<string, string>>,
  ) {}

  async list(tenantId: string, orderIds: string[]): Promise<CustomerStockItem[]> {
    if (orderIds.length === 0) return [];
    const { rows } = await this.db.query<AllocationRow>(
      `select a.order_id,
              s.item_id,
              s.warehouse_id,
              s.batch,
              sum(a.quantity)::int as allocated_quantity
         from inbound.allocation a
         join inbound.stock s
           on s.id = a.stock_id
          and s.tenant_id = a.tenant_id
        where a.tenant_id = $1
          and a.order_id = any($2::uuid[])
        group by a.order_id, s.item_id, s.warehouse_id, s.batch
       having sum(a.quantity) > 0
        order by s.warehouse_id asc, s.item_id asc, s.batch asc, a.order_id asc`,
      [tenantId, orderIds],
    );
    const itemIds = [...new Set(rows.map((row) => row.item_id))];
    const names = itemIds.length > 0 ? await this.itemNames(tenantId, itemIds) : new Map<string, string>();
    return rows.map((row) => ({
      orderId: row.order_id,
      itemId: row.item_id,
      itemName: names.get(row.item_id) ?? null,
      warehouseId: row.warehouse_id,
      batch: row.batch,
      allocatedQuantity: Number(row.allocated_quantity),
    }));
  }
}
