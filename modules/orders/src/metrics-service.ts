import type { Db, MdmPort, OrdersPort, ShipmentMetrics } from "@logistics/contracts";
import { IdSchema } from "@logistics/contracts";

/**
 * Billing needs billable quantities but must not read order or master data
 * tables. Orders owns the aggregation: join its own lines and ask the mdm port
 * for item weights and volumes.
 */
export class OrderMetricsService implements OrdersPort {
  constructor(
    private readonly db: Db,
    private readonly mdm: MdmPort,
  ) {}

  async getOrderCustomer(tenantId: string, orderId: string): Promise<string | null> {
    const { rows } = await this.db.query<{ customer_id: string }>(
      `select customer_id from orders.sales_order where tenant_id = $1 and id = $2`,
      [tenantId, orderId],
    );
    return rows[0]?.customer_id ?? null;
  }

  async getShipmentMetrics(tenantId: string, orderId: string): Promise<ShipmentMetrics | null> {
    const { rows } = await this.db.query<{ item_id: string; quantity: number }>(
      `select l.item_id, l.quantity
         from orders.sales_order_line l
         join orders.sales_order o on o.id = l.order_id
        where o.tenant_id = $1 and o.id = $2`,
      [tenantId, orderId],
    );
    if (rows.length === 0) return null;

    const items = await Promise.all(
      [...new Set(rows.map((row) => row.item_id))].map((itemId) => this.mdm.getItem(tenantId, itemId)),
    );
    const byId = new Map(items.filter((item) => item !== null).map((item) => [item!.id, item!]));

    let weightKg = 0;
    let volumeM3 = 0;
    let pieces = 0;
    for (const row of rows) {
      const item = byId.get(row.item_id);
      weightKg += (item?.weightKg ?? 0) * row.quantity;
      volumeM3 += (item?.volumeM3 ?? 0) * row.quantity;
      pieces += row.quantity;
    }
    return {
      weightKg: Math.round(weightKg * 1000) / 1000,
      volumeM3: Math.round(volumeM3 * 10000) / 10000,
      pieces,
    };
  }

  async listCustomerOrderIds(tenantId: string, customerId: string, limit = 500): Promise<string[]> {
    if (!IdSchema.safeParse(customerId).success) return [];
    const requestedLimit = Number.isNaN(limit) ? 500 : Math.trunc(limit);
    const boundedLimit = Math.min(1000, Math.max(1, requestedLimit));
    const { rows } = await this.db.query<{ id: string }>(
      `select id from orders.sales_order
        where tenant_id = $1 and customer_id = $2
        order by created_at desc, id desc
        limit $3`,
      [tenantId, customerId, boundedLimit],
    );
    return rows.map((row) => row.id);
  }

  async hasCustomerReferences(tenantId: string, customerId: string): Promise<boolean> {
    if (!IdSchema.safeParse(customerId).success) return false;
    const { rows } = await this.db.query<{ has_references: boolean }>(
      `select exists (
         select 1 from orders.sales_order
          where tenant_id = $1 and customer_id = $2
         union all
         select 1 from orders.order_template
          where tenant_id = $1 and customer_id = $2
       ) as has_references`,
      [tenantId, customerId],
    );
    return rows[0]?.has_references === true;
  }
}
