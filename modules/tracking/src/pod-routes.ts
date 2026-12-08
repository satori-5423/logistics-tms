import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requirePermission,
  tenantOf,
} from "@logistics/module-platform";
import type { TrackingService } from "./tracking-service.ts";
import { CreatePodQuerySchema, PodPolicyInputSchema } from "./schemas.ts";
import { requireUuidParam } from "./route-params.ts";

/** Uniform 404 for every POD access failure so presence is not an oracle. */
function podNotFound(): AppError {
  return new AppError("NOT_FOUND", "pod not found");
}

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

  /**
   * Object-level POD download. Staff need tracking:read; a bound customer may
   * only download a POD of a waybill whose order belongs to that customer.
   */
  app.get(
    "/api/v1/tracking/:waybillNo/pods/:fileId",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string; fileId: string };
      const fileId = requireUuidParam(params.fileId, "pod not found");

      const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, params.waybillNo);
      if (!waybill) throw podNotFound();
      const pod = await service.getPod(tenantId, params.waybillNo, fileId);
      if (!pod) throw podNotFound();

      if (principal.customerId) {
        const owner = await ctx.ports.orders.getOrderCustomer(tenantId, waybill.orderId);
        // A waybill owned by another customer must look exactly like a missing
        // one, otherwise the sequential waybill numbers become an oracle.
        if (owner !== principal.customerId) throw podNotFound();
      } else if (!principal.permissions.includes("tracking:read")) {
        throw new AppError("FORBIDDEN", "missing permission: tracking:read");
      }

      const stored = await ctx.ports.files.get(tenantId, fileId);
      if (!stored) throw podNotFound();
      reply.header("content-type", stored.meta.contentType);
      reply.header(
        "content-disposition",
        `inline; filename="${stored.meta.filename.replace(/["\r\n]/g, "")}"`,
      );
      return reply.send(Buffer.from(stored.data));
    },
  );

  /**
   * POD list. Staff need tracking:read; a bound customer may list the PODs of
   * a waybill whose order belongs to that customer, mirroring the download ACL.
   */
  app.get(
    "/api/v1/tracking/:waybillNo/pods",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { waybillNo: string };

      if (principal.customerId) {
        const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, params.waybillNo);
        if (!waybill) throw podNotFound();
        const owner = await ctx.ports.orders.getOrderCustomer(tenantId, waybill.orderId);
        if (owner !== principal.customerId) throw podNotFound();
      } else if (!principal.permissions.includes("tracking:read")) {
        throw new AppError("FORBIDDEN", "missing permission: tracking:read");
      }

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
