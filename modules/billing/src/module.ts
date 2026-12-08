import { fileURLToPath } from "node:url";
import type { AppModule, EventHandler } from "@logistics/contracts";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

/**
 * Fallback while the rate-card contract from issue #39 is pending: a flat
 * freight fee per delivered shipment. The pricing engine in pricing.ts already
 * supports customer, route, weight, volume, piece and minimum-charge rules.
 */
const FLAT_FREIGHT_FEE = { amount: 5000, currency: "CNY" };

export const billingModule: AppModule = {
  name: "billing",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base) {
    return { billing: new BillingService(base.db) };
  },

  registerRoutes(app, ctx) {
    registerBillingRoutes(app, ctx);
  },

  createEventHandlers(ctx) {
    const shipmentDelivered: EventHandler = async (event) => {
      if (event.name !== "shipment.delivered") return;
      await ctx.ports.billing.createCharge({
        tenantId: event.tenantId,
        customerId: event.payload.customerId,
        orderId: event.payload.orderId,
        waybillNo: event.payload.waybillNo,
        description: "Freight charge",
        amount: FLAT_FREIGHT_FEE,
      });
    };
    return { "shipment.delivered": shipmentDelivered };
  },
};

export default billingModule;
