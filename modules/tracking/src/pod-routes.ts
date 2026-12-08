import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission, tenantOf } from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { CreatePodQuerySchema, PodPolicyInputSchema } from "./schemas.ts";

export function registerPodRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.tracking as TrackingService;

  /**
   * Single step POD capture: the image is stored through the platform files
   * port and only the file id is kept in tracking. No public URL is derived
   * from the id; downloads stay behind `GET /api/v1/files/:id` until object
   * level ACLs are designed.
   */
  app.post(
    "/api/v1/tracking/:waybillNo/pods",
    { preHandler: [requirePermission("tracking:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };
      const query = parseQuery(CreatePodQuerySchema, request.query);

      const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, params.waybillNo);
      if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");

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

  app.get(
    "/api/v1/tracking/:waybillNo/pods",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { waybillNo: string };
      const items = await service.listPods(tenantId, params.waybillNo);
      return { items };
    },
  );

  app.get(
    "/api/v1/tracking/pod-policy",
    { preHandler: [requirePermission("tracking:read")] },
    async (request) => {
      return service.getPodPolicy(tenantOf(request));
    },
  );

  app.put(
    "/api/v1/tracking/pod-policy",
    { preHandler: [requirePermission("tracking:write")] },
    async (request) => {
      const input = parseBody(PodPolicyInputSchema, request.body);
      return service.setPodPolicy(tenantOf(request), input.requirePodOnDelivery);
    },
  );
}
