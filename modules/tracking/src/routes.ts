import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CreateTrackingEventInputSchema } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import type { SlidingWindowRateLimiter } from "@logistics/module-platform";
import {
  createPublicTrackingLimiter,
  publicTrackingUnavailable,
  redactWaybillNo,
} from "./public-tracking.ts";
import { registerPodRoutes } from "./pod-routes.ts";
import { registerExceptionRoutes } from "./exception-routes.ts";
import { registerGeofenceRoutes } from "./geofence-routes.ts";
import { registerDeliveryAttemptRoutes } from "./delivery-attempt-routes.ts";
import { registerAlertRoutes } from "./alert-routes.ts";
import { registerTemperatureRoutes } from "./temperature-routes.ts";
import { registerDriverRoutes } from "./driver-routes.ts";
import { registerClaimRoutes } from "./claim-routes.ts";

export interface TrackingRouteDeps {
  /** Shared per-process limiter; tests inject one with a controllable clock. */
  publicTrackingLimiter?: SlidingWindowRateLimiter;
}

export function registerTrackingRoutes(app: FastifyInstance, ctx: ModuleContext, deps: TrackingRouteDeps = {}): void {
  const service = ctx.ports.tracking as TrackingService;
  const publicTrackingLimiter = deps.publicTrackingLimiter ?? createPublicTrackingLimiter();

  registerPodRoutes(app, ctx);
  registerExceptionRoutes(app, ctx);
  registerGeofenceRoutes(app, ctx);
  registerDeliveryAttemptRoutes(app, ctx);
  registerAlertRoutes(app, ctx);
  registerTemperatureRoutes(app, ctx);
  registerDriverRoutes(app, ctx);
  registerClaimRoutes(app, ctx);

  app.post(
    "/api/v1/tracking/events",
    { preHandler: [requirePermission("tracking:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateTrackingEventInputSchema, request.body);
      const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, input.waybillNo);
      if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
      const event = await ctx.ports.tracking.appendEvent(tenantId, {
        waybillNo: input.waybillNo,
        status: input.status,
        location: input.location ?? null,
        note: input.note ?? null,
        occurredAt: input.occurredAt ?? new Date().toISOString(),
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
      });
      reply.code(201);
      return event;
    },
  );

  app.get(
    "/api/v1/tracking/:waybillNo",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { waybillNo: string };
      const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, params.waybillNo);
      if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
      const events = await ctx.ports.tracking.listEvents(tenantId, params.waybillNo);
      return { waybill, events };
    },
  );

  app.get(
    "/api/v1/tracking/:waybillNo/sla",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const report = await service.getSla(tenantOf(request), params.waybillNo);
      if (!report) throw new AppError("NOT_FOUND", "waybill not found");
      return report;
    },
  );

  app.get(
    "/api/v1/tracking/:waybillNo/eta",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const forecast = await service.getEta(tenantOf(request), params.waybillNo);
      if (!forecast) throw new AppError("NOT_FOUND", "waybill not found");
      return forecast;
    },
  );

  app.get("/api/v1/public/tracking/:waybillNo", async (request, reply) => {
    const params = request.params as { waybillNo: string };
    const ip = request.ip;
    const waybillLog = redactWaybillNo(params.waybillNo);

    // Count every request before any lookup: the limiter must not become an
    // oracle that only activates for existing or missing waybills.
    const decision = publicTrackingLimiter.check(ip);
    if (!decision.allowed) {
      reply.header("retry-after", String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))));
      request.log.warn(
        { ip, waybillNo: waybillLog, retryAfterMs: decision.retryAfterMs, reason: "rate_limited" },
        "public tracking request throttled",
      );
      throw publicTrackingUnavailable();
    }

    if (!ctx.config.publicTrackingEnabled) {
      request.log.warn({ ip, waybillNo: waybillLog, reason: "disabled" }, "public tracking request rejected");
      throw publicTrackingUnavailable();
    }

    const waybill = await ctx.ports.transport.getByWaybillNoAnyTenant(params.waybillNo);
    if (!waybill) {
      request.log.info({ ip, waybillNo: waybillLog, reason: "unknown_waybill" }, "public tracking lookup failed");
      throw publicTrackingUnavailable();
    }

    // Public tracking must never expose coordinates: allowlist the event fields
    // instead of spreading the stored event.
    const events = (await ctx.ports.tracking.listEvents(waybill.tenantId, params.waybillNo)).map((event) => ({
      id: event.id,
      waybillNo: event.waybillNo,
      status: event.status,
      location: event.location,
      note: event.note,
      occurredAt: event.occurredAt,
    }));
    return {
      waybillNo: waybill.waybillNo,
      status: waybill.status,
      originCity: waybill.originCity,
      destinationCity: waybill.destinationCity,
      estimatedDelivery: waybill.estimatedDelivery,
      events,
    };
  });
}
