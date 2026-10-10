import type { EventHandler, ModuleContext } from "@logistics/contracts";

export function createOutboundEventHandlers(ctx: ModuleContext): Record<string, EventHandler> {
  const delivered: EventHandler = async (event) => {
    if (event.name !== "shipment.delivered") return;
    await ctx.db.query(
      `update outbound.shipment
          set status = 'DELIVERED'
        where tenant_id = $1 and order_id = $2`,
      [event.tenantId, event.payload.orderId],
    );
  };
  return { "shipment.delivered": delivered };
}
