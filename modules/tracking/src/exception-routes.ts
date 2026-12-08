import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { requireUuidParam } from "./route-params.ts";
import {
  ExceptionListQuerySchema,
  ExceptionReportQuerySchema,
  RecordExceptionActionInputSchema,
  UpdateClaimInputSchema,
} from "./schemas.ts";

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
    "/api/v1/tracking/exceptions/report",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const query = parseQuery(ExceptionReportQuerySchema, request.query);
      return service.exceptionReport(tenantOf(request), {
        groupBy: query.groupBy ?? "reason",
        from: query.from,
        to: query.to,
      });
    },
  );

  app.get(
    "/api/v1/tracking/exceptions/:id",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const params = request.params as { id: string };
      const id = requireUuidParam(params.id, "exception not found");
      const result = await service.getException(tenantOf(request), id);
      if (!result) throw new AppError("NOT_FOUND", "exception not found");
      return result;
    },
  );

  app.post(
    "/api/v1/tracking/exceptions/:id/claim",
    { preHandler: [requirePermission("tracking:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const id = requireUuidParam(params.id, "exception not found");
      const input = parseBody(UpdateClaimInputSchema, request.body);

      const result = await service.updateClaim(tenantId, id, {
        status: input.status,
        note: input.note,
      });
      if (!result) throw new AppError("NOT_FOUND", "exception not found");

      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "tracking.exception.claim",
        entity: "tracking.exception",
        entityId: result.exception.id,
        data: {
          from: result.previous,
          to: result.exception.claimStatus,
          note: result.exception.claimNote,
        },
      });
      return { exception: result.exception };
    },
  );

  app.post(
    "/api/v1/tracking/exceptions/:id/actions",
    { preHandler: [requirePermission("tracking:write")] },
    async (request, reply) => {
      const params = request.params as { id: string };
      const id = requireUuidParam(params.id, "exception not found");
      const input = parseBody(RecordExceptionActionInputSchema, request.body);
      const result = await service.recordExceptionAction(tenantOf(request), id, {
        action: input.action,
        note: input.note,
        actorUserId: principalOf(request).userId,
      });
      reply.code(201);
      return result;
    },
  );
}
