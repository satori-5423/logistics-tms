import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { CreateDeliveryAttemptInputSchema } from "./schemas.ts";

export function registerDeliveryAttemptRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.tracking as TrackingService;

  app.get(
    "/api/v1/tracking/:waybillNo/delivery-attempts",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const items = await service.listDeliveryAttempts(tenantOf(request), params.waybillNo);
      return { items };
    },
  );

  app.post(
    "/api/v1/tracking/:waybillNo/delivery-attempts",
    { preHandler: [requirePermission("tracking:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string };
      const input = parseBody(CreateDeliveryAttemptInputSchema, request.body);
      const attempt = await service.recordDeliveryAttempt(tenantOf(request), params.waybillNo, input);
      reply.code(201);
      return attempt;
    },
  );
}
