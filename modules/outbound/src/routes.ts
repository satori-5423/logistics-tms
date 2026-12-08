import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { requirePermission, tenantOf } from "@logistics/module-platform";

export function registerOutboundRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get("/api/v1/shipments", { preHandler: [requirePermission("warehouse:read")] }, async (request) => {
    const items = await ctx.ports.outbound.list(tenantOf(request));
    return { items };
  });

  app.post(
    "/api/v1/shipments/:id/dispatch",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const params = request.params as { id: string };
      await ctx.ports.outbound.markDispatched(tenantOf(request), params.id);
      return { ok: true };
    },
  );
}
