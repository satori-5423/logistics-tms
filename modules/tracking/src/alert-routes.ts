import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { AlertQuerySchema } from "./schemas.ts";

export function registerAlertRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.tracking as TrackingService;

  app.get(
    "/api/v1/tracking/alerts",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const query = parseQuery(AlertQuerySchema, request.query);
      const items = await service.listAlerts(tenantOf(request), {
        staleHours: query.staleHours ?? 24,
        dwellHours: query.dwellHours ?? 12,
        asOf: query.asOf,
      });
      return { items };
    },
  );
}
