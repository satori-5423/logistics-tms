import type { EventHandler, ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { recordOrderRevision } from "./revisions.ts";
import { allocateCreatedOrder, type OrderRow } from "./routes/shared.ts";

export function createOrderEventHandlers(ctx: ModuleContext): Record<string, EventHandler> {
  const delivered: EventHandler = async (event) => {
    if (event.name !== "shipment.delivered") return;
    const result = await ctx.db.query(
      `update orders.sales_order
          set status = 'DELIVERED', updated_at = now()
        where tenant_id = $1 and id = $2 and status = 'SHIPPED'`,
      [event.tenantId, event.payload.orderId],
    );
    if (result.rowCount && result.rowCount > 0) {
      await recordOrderRevision(ctx, event.tenantId, event.payload.orderId);
    }
  };

  const stockReceived: EventHandler = async (event) => {
    if (event.name !== "stock.received") return;
    const { warehouseId, itemId } = event.payload;
    const { rows: orders } = await ctx.db.query<OrderRow>(
      `select o.*
         from orders.sales_order o
        where o.tenant_id = $1
          and o.warehouse_id = $2
          and o.status = 'CREATED'
          and exists (
            select 1
              from orders.backorder b
             where b.tenant_id = o.tenant_id
               and b.order_id = o.id
               and b.status = 'OPEN'
               and b.item_id = $3
          )
        order by o.priority desc, o.requested_date asc nulls last, o.created_at asc, o.id asc
        limit 100`,
      [event.tenantId, warehouseId, itemId],
    );

    for (const order of orders) {
      try {
        await allocateCreatedOrder(ctx, event.tenantId, order, undefined);
      } catch (error) {
        if (error instanceof AppError && error.code === "UNPROCESSABLE") continue;
        throw error;
      }
      await ctx.db.query(
        `update orders.backorder
            set status = 'FULFILLED', updated_at = now()
          where tenant_id = $1 and order_id = $2 and status = 'OPEN'`,
        [event.tenantId, order.id],
      );
    }
  };

  return { "shipment.delivered": delivered, "stock.received": stockReceived };
}
