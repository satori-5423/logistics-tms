import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, CreateTrackingEventInputSchema } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";

export function registerTrackingRoutes(app: FastifyInstance, ctx: ModuleContext): void {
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

  app.get("/api/v1/public/tracking/:waybillNo", async (request) => {
    if (!ctx.config.publicTrackingEnabled) {
      throw new AppError("NOT_FOUND", "public tracking is disabled");
    }
    const params = request.params as { waybillNo: string };
    const waybill = await ctx.ports.transport.getByWaybillNoAnyTenant(params.waybillNo);
    if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
    const events = await ctx.ports.tracking.listEvents(waybill.tenantId, params.waybillNo);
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
