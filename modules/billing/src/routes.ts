import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { principalOf, requireAuth } from "@logistics/module-platform";
import type { BillingService } from "./billing-service.ts";

export function registerBillingRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get("/api/v1/charges", { preHandler: [requireAuth()] }, async (request) => {
    const principal = principalOf(request);
    const service = ctx.ports.billing as BillingService;

    if (principal.customerId) {
      const items = await service.listForCustomer(principal.tenantId, principal.customerId);
      return { items };
    }

    if (!principal.permissions.includes("billing:read")) {
      throw new AppError("FORBIDDEN", "missing permission: billing:read");
    }
    const items = await service.list(principal.tenantId);
    return { items };
  });
}
