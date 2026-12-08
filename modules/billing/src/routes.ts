import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { requirePermission, tenantOf } from "@logistics/module-platform";
import type { BillingService } from "./billing-service.ts";

export function registerBillingRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get("/api/v1/charges", { preHandler: [requirePermission("billing:read")] }, async (request) => {
    const service = ctx.ports.billing as BillingService;
    const items = await service.list(tenantOf(request));
    return { items };
  });
}
