import { fileURLToPath } from "node:url";
import type { AppModule, EventHandler } from "@logistics/contracts";
import { FLAT_FREIGHT_FEE } from "./billing-defaults.ts";
import { BillingService } from "./billing-service.ts";
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";
import { registerBillingRoutes } from "./routes.ts";
import { SurchargeService } from "./surcharge-service.ts";

export const billingModule: AppModule = {
  name: "billing",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base) {
    return { billing: new BillingService(base.db, base.events) };
  },

  registerRoutes(app, ctx) {
    registerBillingRoutes(app, ctx);
  },

  createEventHandlers(ctx) {
    const rates = new RateService(new RateRepository(ctx.db));
    const surcharges = new SurchargeService(ctx.db);
    const billing = ctx.ports.billing as BillingService;

    const shipmentDelivered: EventHandler = async (event) => {
      if (event.name !== "shipment.delivered") return;

      const { tenantId } = event;
      const { orderId, customerId, waybillNo } = event.payload;
      const [metrics, waybill] = await Promise.all([
        ctx.ports.orders.getShipmentMetrics(tenantId, orderId),
        ctx.ports.transport.getByWaybillNo(tenantId, waybillNo),
      ]);

      const quote = metrics
        ? await rates.quote(
            tenantId,
            {
              customerId,
              originCity: waybill?.originCity,
              destinationCity: waybill?.destinationCity,
              weightKg: metrics.weightKg,
              volumeM3: metrics.volumeM3,
              pieces: metrics.pieces,
            },
            event.occurredAt.slice(0, 10),
          )
        : null;

      await billing.createCharge({
        tenantId,
        customerId,
        orderId,
        waybillNo,
        description: quote ? "Freight charge" : "Freight charge (flat fallback)",
        amount: quote ? quote.amount : FLAT_FREIGHT_FEE,
        rateCardId: quote?.rateCardId ?? null,
        rateRuleId: quote?.rateRuleId ?? null,
        basis: quote?.basis ?? null,
        billableQuantity: quote?.billableQuantity ?? null,
        unitPrice: quote?.unitPrice?.amount ?? null,
        minimumApplied: quote?.minimumApplied ?? false,
        originCity: waybill?.originCity ?? null,
        destinationCity: waybill?.destinationCity ?? null,
        carrierId: waybill?.carrierId ?? null,
        carrierName: waybill?.carrierName ?? null,
      });

      const applicable = await surcharges.findApplicable(
        tenantId,
        customerId,
        waybill?.originCity ?? null,
        waybill?.destinationCity ?? null,
        event.occurredAt.slice(0, 10),
      );
      for (const rule of applicable) {
        await billing.createCharge({
          tenantId,
          customerId,
          orderId,
          waybillNo,
          description: `Surcharge: ${rule.note}`,
          amount: rule.amount,
          chargeKey: `SURCHARGE:${rule.id}`,
          originCity: waybill?.originCity ?? null,
          destinationCity: waybill?.destinationCity ?? null,
          carrierId: waybill?.carrierId ?? null,
          carrierName: waybill?.carrierName ?? null,
        });
      }
    };
    return { "shipment.delivered": shipmentDelivered };
  },
};

export default billingModule;
