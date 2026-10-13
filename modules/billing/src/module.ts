import { fileURLToPath } from "node:url";
import type { AppModule, EventHandler } from "@logistics/contracts";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

/**
 * Demo pricing rule: a flat freight fee per delivered shipment. Billing owns
 * this rule; replacing it with rate cards is tracked as a M3 feature issue.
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
