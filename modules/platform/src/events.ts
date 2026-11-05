import type { EventHandler, ModuleContext } from "@logistics/contracts";

/** Consumer-side notifications for events owned by other modules. */
export function createPlatformEventHandlers(ctx: ModuleContext): Record<string, EventHandler> {
  const shipmentDelivered: EventHandler = async (event) => {
    if (event.name !== "shipment.delivered") return;
    const body = `Waybill ${event.payload.waybillNo} has been delivered.`;
    await ctx.db.query(
      `insert into platform.notification (id, tenant_id, user_id, type, title, body)
       select gen_random_uuid(), $1, u.id, $2, $3, $4
         from platform.app_user u
         left join platform.notification_preference p
           on p.user_id = u.id and p.type = $2
        where u.tenant_id = $1
          and u.customer_id = $5
          and u.customer_status = 'active'
          and u.active = true
          and coalesce(p.in_app, true) = true
       on conflict (tenant_id, user_id, type, body) do nothing`,
      [
        event.tenantId,
        "shipment.delivered",
        "Shipment delivered",
        body,
        event.payload.customerId,
      ],
    );
  };

  return { "shipment.delivered": shipmentDelivered };
}
