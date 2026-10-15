import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { ExceptionListQuerySchema, RecordExceptionActionInputSchema } from "./schemas.ts";

export function registerExceptionRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.tracking as TrackingService;

  app.get(
    "/api/v1/tracking/exceptions",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const query = parseQuery(ExceptionListQuerySchema, request.query);
      const items = await service.listExceptions(tenantOf(request), query);
      return { items };
    },
  );

  app.get(
    "/api/v1/tracking/exceptions/:id",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const params = request.params as { id: string };
      const result = await service.getException(tenantOf(request), params.id);
      if (!result) throw new AppError("NOT_FOUND", "exception not found");
      return result;
    },
  );

  app.post(
    "/api/v1/tracking/exceptions/:id/actions",
    { preHandler: [requirePermission("tracking:write")] },
    async (request, reply) => {
      const params = request.params as { id: string };
      const input = parseBody(RecordExceptionActionInputSchema, request.body);
      const result = await service.recordExceptionAction(tenantOf(request), params.id, {
        action: input.action,
        note: input.note,
        actorUserId: principalOf(request).userId,
      });
      reply.code(201);
      return result;
    },
  );
}
