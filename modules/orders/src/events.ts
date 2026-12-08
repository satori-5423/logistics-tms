import type { EventHandler, ModuleContext } from "@logistics/contracts";

export function createOrderEventHandlers(ctx: ModuleContext): Record<string, EventHandler> {
  const delivered: EventHandler = async (event) => {
    if (event.name !== "shipment.delivered") return;
    await ctx.db.query(
      `update orders.sales_order
          set status = 'DELIVERED', updated_at = now()
        where tenant_id = $1 and id = $2 and status = 'SHIPPED'`,
      [event.tenantId, event.payload.orderId],
    );
  };
  return { "shipment.delivered": delivered };
}
