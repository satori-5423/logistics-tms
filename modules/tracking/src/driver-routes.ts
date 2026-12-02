import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { CreatePodQuerySchema, DriverTrackingEventInputSchema } from "./schemas.ts";

/**
 * Driver scoped routes. Every failure (unknown waybill, unassigned waybill,
 * waybill assigned to another driver, missing transport capability) returns the
 * same 404 so drivers cannot probe waybill existence.
 */
function driverWaybillNotFound(): AppError {
  return new AppError("NOT_FOUND", "waybill not found");
}

async function assertAssignedDriver(
  ctx: ModuleContext,
  tenantId: string,
  waybillNo: string,
  driverUserId: string,
): Promise<void> {
  if (!ctx.ports.transport.getDriverUserId) throw driverWaybillNotFound();
  const assigned = await ctx.ports.transport.getDriverUserId(tenantId, waybillNo);
  if (!assigned || assigned !== driverUserId) throw driverWaybillNotFound();
  // Defence in depth: the port must not expose a waybill of another tenant even
  // if it reports an assignment by coincidence.
  const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, waybillNo);
  if (!waybill) throw driverWaybillNotFound();
}

export function registerDriverRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.tracking as TrackingService;

  app.post(
    "/api/v1/driver/waybills/:waybillNo/events",
    { preHandler: [requirePermission("driver:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };

      await assertAssignedDriver(ctx, tenantId, params.waybillNo, principal.userId);

      const input = parseBody(DriverTrackingEventInputSchema, request.body);
      const event = await service.appendEvent(tenantId, {
        waybillNo: params.waybillNo,
        status: input.status,
        location: input.location ?? null,
        note: input.note ?? null,
        occurredAt: input.occurredAt ?? ctx.clock.now().toISOString(),
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
      });
      reply.code(201);
      return event;
    },
  );

  app.post(
    "/api/v1/driver/waybills/:waybillNo/pods",
    { preHandler: [requirePermission("driver:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      const query = parseQuery(CreatePodQuerySchema, request.query);

      await assertAssignedDriver(ctx, tenantId, params.waybillNo, principal.userId);

      const file = await request.file();
      if (!file) throw new AppError("VALIDATION_FAILED", "multipart field 'file' is required");
      const data = await file.toBuffer();

      const saved = await ctx.ports.files.save({
        tenantId,
        ownerEntity: "tracking.waybill",
        ownerId: params.waybillNo,
        filename: file.filename || "pod",
        contentType: file.mimetype || "application/octet-stream",
        data,
        uploadedBy: principal.userId,
      });

      const pod = await service.recordPod(tenantId, params.waybillNo, {
        fileId: saved.id,
        kind: query.kind ?? "PHOTO",
        note: query.note,
        receivedBy: query.receivedBy,
        capturedAt: query.capturedAt,
        uploadedBy: principal.userId,
      });
      reply.code(201);
      return pod;
    },
  );
}
