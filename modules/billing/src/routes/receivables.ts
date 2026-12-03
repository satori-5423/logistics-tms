import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, DateOnlySchema, IdSchema } from "@logistics/contracts";
import { parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { AgingService } from "../aging-service.ts";
import type { BillingService } from "../billing-service.ts";
import { CarrierReconciliationService } from "../carrier-reconciliation-service.ts";
import { CustomerParams } from "./shared.ts";

const AgingQuery = z.object({
  asOf: DateOnlySchema.optional(),
});

const ReconciliationQuery = z.object({
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
  carrierId: IdSchema.optional(),
});

export function registerReceivableRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const aging = new AgingService(ctx.db);
  const reconciliation = new CarrierReconciliationService(ctx.db);

  app.get(
    "/api/v1/billing/aging",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(AgingQuery, request.query);
      const asOf = query.asOf ?? ctx.clock.now().toISOString().slice(0, 10);
      return aging.report(tenantOf(request), asOf);
    },
  );

  app.get(
    "/api/v1/billing/customers/:customerId/outstanding",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const params = CustomerParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid path parameters", params.error.issues);
      }
      const items = await (ctx.ports.billing as BillingService).customerOutstanding(
        tenantOf(request),
        params.data.customerId,
      );
      return { items };
    },
  );

  app.get(
    "/api/v1/billing/carrier-reconciliation",
    { preHandler: [requirePermission("billing:read")] },
    async (request) => {
      const query = parseQuery(ReconciliationQuery, request.query);
      return reconciliation.report(tenantOf(request), query);
    },
  );
}
