import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import {
  CreateTemperatureReadingInputSchema,
  TemperatureAlertsQuerySchema,
  TemperaturePolicyInputSchema,
} from "./schemas.ts";

export function registerTemperatureRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.tracking as TrackingService;

  app.get(
    "/api/v1/tracking/temperature-policy",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const policy = await service.getTemperaturePolicy(tenantOf(request));
      if (!policy) throw new AppError("NOT_FOUND", "temperature policy is not set");
      return policy;
    },
  );

  app.put(
    "/api/v1/tracking/temperature-policy",
    { preHandler: [requirePermission("tracking:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const input = parseBody(TemperaturePolicyInputSchema, request.body);
      const policy = await service.setTemperaturePolicy(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "tracking.temperature_policy.update",
        entity: "tracking.temperature_policy",
        entityId: tenantId,
        data: { minC: policy.minC, maxC: policy.maxC },
      });
      return policy;
    },
  );

  app.post(
    "/api/v1/tracking/:waybillNo/temperatures",
    { preHandler: [requirePermission("tracking:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      const input = parseBody(CreateTemperatureReadingInputSchema, request.body);
      const reading = await service.recordTemperatureReading(tenantId, params.waybillNo, input);
      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "tracking.temperature_reading.create",
        entity: "tracking.temperature_reading",
        entityId: reading.id,
        data: { waybillNo: reading.waybillNo, celsius: reading.celsius },
      });
      reply.code(201);
      return reading;
    },
  );

  app.get(
    "/api/v1/tracking/:waybillNo/temperatures",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const items = await service.listTemperatureReadings(tenantOf(request), params.waybillNo);
      return { items };
    },
  );

  app.get(
    "/api/v1/tracking/temperature-alerts",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const query = parseQuery(TemperatureAlertsQuerySchema, request.query);
      const items = await service.listTemperatureAlerts(tenantOf(request), query);
      return { items };
    },
  );
}
