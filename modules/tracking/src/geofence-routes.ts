import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { CheckGeofencesInputSchema, CreateGeofenceInputSchema } from "./schemas.ts";
import { requireUuidParam } from "./route-params.ts";

export function registerGeofenceRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.tracking as TrackingService;

  app.post(
    "/api/v1/tracking/geofences",
    { preHandler: [requirePermission("tracking:write")] },
    async (request, reply) => {
      const input = parseBody(CreateGeofenceInputSchema, request.body);
      const geofence = await service.createGeofence(tenantOf(request), input);
      reply.code(201);
      return geofence;
    },
  );

  app.get(
    "/api/v1/tracking/geofences",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const items = await service.listGeofences(tenantOf(request));
      return { items };
    },
  );

  app.delete(
    "/api/v1/tracking/geofences/:id",
    { preHandler: [requirePermission("tracking:write")] },
    async (request, reply) => {
      const params = request.params as { id: string };
      const id = requireUuidParam(params.id, "geofence not found");
      const deleted = await service.deleteGeofence(tenantOf(request), id);
      if (!deleted) throw new AppError("NOT_FOUND", "geofence not found");
      reply.code(204);
      return null;
    },
  );

  app.post(
    "/api/v1/tracking/geofences/check",
    { preHandler: [requirePermission("tracking:write")] },
    async (request) => {
      const input = parseBody(CheckGeofencesInputSchema, request.body);
      return service.checkGeofences(tenantOf(request), input);
    },
  );
}
