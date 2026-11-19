import { fileURLToPath } from "node:url";
import type { AppModule, EventHandler } from "@logistics/contracts";
import { registerReportingRoutes } from "./routes.ts";

/**
 * Reporting owns only its read model. Everything it knows arrives through
 * domain events; ports are used to resolve display data such as customer names.
 */
export const reportingModule: AppModule = {
  name: "reporting",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  registerRoutes(app, ctx) {
    registerReportingRoutes(app, ctx);
  },

  createEventHandlers(ctx) {
    const orderCreated: EventHandler = async (event) => {
      if (event.name !== "order.created") return;
      const { orderId, customerId, reference, warehouseId } = event.payload;
      await ctx.db.query(
        `insert into reporting.order_fact
           (tenant_id, order_id, customer_id, reference, warehouse_id, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6::timestamptz, now())
         on conflict (tenant_id, order_id) do update
           set customer_id = excluded.customer_id,
               reference = excluded.reference,
               warehouse_id = excluded.warehouse_id,
               updated_at = now()`,
        [event.tenantId, orderId, customerId, reference, warehouseId, event.occurredAt],
      );
    };

    const orderShipped: EventHandler = async (event) => {
      if (event.name !== "order.shipped") return;
      const waybill = await ctx.ports.transport.getByWaybillNo(
        event.tenantId,
        event.payload.waybillNo,
      );
      await ctx.db.query(
        `update reporting.order_fact
            set shipped_at = coalesce(shipped_at, $3::timestamptz),
                promised_date = coalesce(promised_date, $4::date),
                updated_at = now()
          where tenant_id = $1 and order_id = $2`,
        [
          event.tenantId,
          event.payload.orderId,
          event.occurredAt,
          waybill?.estimatedDelivery ?? null,
        ],
      );
    };

    const orderCancelled: EventHandler = async (event) => {
      if (event.name !== "order.cancelled") return;
      await ctx.db.query(
        `update reporting.order_fact
            set cancelled_at = coalesce(cancelled_at, $3::timestamptz),
                updated_at = now()
          where tenant_id = $1 and order_id = $2`,
        [event.tenantId, event.payload.orderId, event.occurredAt],
      );
    };

    const shipmentDelivered: EventHandler = async (event) => {
      if (event.name !== "shipment.delivered") return;
      const { orderId, waybillNo } = event.payload;
      const waybill = await ctx.ports.transport.getByWaybillNo(event.tenantId, waybillNo);
      await ctx.db.query(
        `update reporting.order_fact
            set delivered_at = coalesce(delivered_at, $3::timestamptz),
                promised_date = coalesce(promised_date, $7::date),
                origin_city = coalesce($4, origin_city),
                destination_city = coalesce($5, destination_city),
                carrier_name = coalesce($6, carrier_name),
                updated_at = now()
          where tenant_id = $1 and order_id = $2`,
        [
          event.tenantId,
          orderId,
          event.occurredAt,
          waybill?.originCity ?? null,
          waybill?.destinationCity ?? null,
          waybill?.carrierName ?? null,
          waybill?.estimatedDelivery ?? null,
        ],
      );
    };

    const trackingUpdated: EventHandler = async (event) => {
      if (event.name !== "tracking.updated") return;
      if (event.payload.status !== "EXCEPTION") return;
      const waybill = await ctx.ports.transport.getByWaybillNo(
        event.tenantId,
        event.payload.waybillNo,
      );
      if (!waybill) return;
      await ctx.db.query(
        `update reporting.order_fact
            set exception_count = exception_count + 1,
                last_exception_at = greatest(
                  coalesce(last_exception_at, $3::timestamptz),
                  $3::timestamptz
                ),
                updated_at = now()
          where tenant_id = $1 and order_id = $2`,
        [event.tenantId, waybill.orderId, event.occurredAt],
      );
    };

    const chargeCreated: EventHandler = async (event) => {
      if (event.name !== "charge.created") return;
      const { chargeId, orderId, amount, currency } = event.payload;
      await ctx.db.query(
        `insert into reporting.revenue_fact
           (tenant_id, charge_id, order_id, amount, currency, occurred_at)
         values ($1, $2, $3, $4, $5, $6::timestamptz)
         on conflict (tenant_id, charge_id) do nothing`,
        [event.tenantId, chargeId, orderId, amount, currency, event.occurredAt],
      );
    };

    return {
      "order.created": orderCreated,
      "order.shipped": orderShipped,
      "order.cancelled": orderCancelled,
      "shipment.delivered": shipmentDelivered,
      "tracking.updated": trackingUpdated,
      "charge.created": chargeCreated,
    };
  },
};

export default reportingModule;
