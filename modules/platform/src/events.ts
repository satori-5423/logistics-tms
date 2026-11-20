import type { EventHandler, ModuleContext } from "@logistics/contracts";

interface CustomerNotificationInput {
  tenantId: string;
  customerId: string;
  type: string;
  title: string;
  body: string;
}

/** Insert one notification per active, bound customer user that has in-app enabled. */
async function notifyCustomer(
  ctx: ModuleContext,
  input: CustomerNotificationInput,
): Promise<void> {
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
    [input.tenantId, input.type, input.title, input.body, input.customerId],
  );
}

/** Consumer-side notifications for events owned by other modules. */
export function createPlatformEventHandlers(ctx: ModuleContext): Record<string, EventHandler> {
  const shipmentDelivered: EventHandler = async (event) => {
    if (event.name !== "shipment.delivered") return;
    await notifyCustomer(ctx, {
      tenantId: event.tenantId,
      customerId: event.payload.customerId,
      type: "shipment.delivered",
      title: "Shipment delivered",
      body: `Waybill ${event.payload.waybillNo} has been delivered.`,
    });
  };

  const orderShipped: EventHandler = async (event) => {
    if (event.name !== "order.shipped") return;
    const customerId = await ctx.ports.orders.getOrderCustomer(
      event.tenantId,
      event.payload.orderId,
    );
    if (!customerId) return;
    await notifyCustomer(ctx, {
      tenantId: event.tenantId,
      customerId,
      type: "order.shipped",
      title: "Order shipped",
      body: `Order ${event.payload.reference} has shipped on waybill ${event.payload.waybillNo}.`,
    });
  };

  const orderCancelled: EventHandler = async (event) => {
    if (event.name !== "order.cancelled") return;
    const customerId = await ctx.ports.orders.getOrderCustomer(
      event.tenantId,
      event.payload.orderId,
    );
    if (!customerId) return;
    const reason = event.payload.reason?.trim();
    await notifyCustomer(ctx, {
      tenantId: event.tenantId,
      customerId,
      type: "order.cancelled",
      title: "Order cancelled",
      body: `Order ${event.payload.reference} was cancelled${reason ? `: ${reason}` : ""}.`,
    });
  };

  return {
    "shipment.delivered": shipmentDelivered,
    "order.shipped": orderShipped,
    "order.cancelled": orderCancelled,
  };
}
