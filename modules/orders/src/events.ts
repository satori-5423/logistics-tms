import type { EventHandler, ModuleContext } from "@logistics/contracts";
import { recordOrderRevision } from "./revisions.ts";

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
  return { "shipment.delivered": delivered };
}
