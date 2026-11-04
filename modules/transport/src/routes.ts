import type { FastifyInstance } from "fastify";
import type { ModuleContext, Waybill } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { CarrierScorecardQuerySchema, CarrierScorecardService } from "./carrier-scorecard.ts";
import type { CarrierPolicy, CarrierPolicyInput } from "./carrier-selection.ts";
import { CarrierPolicyInputSchema } from "./carrier-selection.ts";
import { CreateDeliveryWindowInputSchema, DeliveryWindowService } from "./delivery-window.ts";
import type { WaybillService } from "./waybill-service.ts";

interface CarrierPolicyResponse {
  strategy: CarrierPolicy["strategy"] | null;
  preferredCarrierId: string | null;
  preferredCarrierName: string | null;
}

function toResponse(policy: CarrierPolicy | null): CarrierPolicyResponse {
  if (!policy) return { strategy: null, preferredCarrierId: null, preferredCarrierName: null };
  return {
    strategy: policy.strategy,
    preferredCarrierId: policy.preferredCarrierId,
    preferredCarrierName: policy.preferredCarrierName,
  };
}

export function registerTransportRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const service = ctx.ports.transport as WaybillService;
  const scorecards = new CarrierScorecardService(ctx.db, ctx.ports.tracking, ctx.ports.mdm);
  const deliveryWindows = new DeliveryWindowService(ctx.db);

  /** Delivery window routes are nested under a waybill, so it must exist. */
  async function requireWaybill(tenantId: string, waybillNo: string): Promise<void> {
    const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, waybillNo);
    if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
  }

  app.get("/api/v1/waybills", { preHandler: [requirePermission("transport:read")] }, async (request) => {
    const items = await service.list(tenantOf(request));
    return { items };
  });

  app.get(
    "/api/v1/waybills/:waybillNo",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const waybill = await ctx.ports.transport.getByWaybillNo(tenantOf(request), params.waybillNo);
      if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
      return waybill;
    },
  );

  app.get(
    "/api/v1/transport/carrier-policy",
    { preHandler: [requirePermission("transport:read")] },
    async (request): Promise<CarrierPolicyResponse> => toResponse(await service.getPolicy(tenantOf(request))),
  );

  app.put(
    "/api/v1/transport/carrier-policy",
    { preHandler: [requirePermission("transport:write")] },
    async (request): Promise<CarrierPolicyResponse> => {
      const input: CarrierPolicyInput = parseBody(CarrierPolicyInputSchema, request.body);
      return toResponse(await service.setPolicy(tenantOf(request), input));
    },
  );

  app.get(
    "/api/v1/carriers/:id/scorecard",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { id: string };
      const query = parseQuery(CarrierScorecardQuerySchema, request.query);
      return scorecards.get(tenantOf(request), params.id, {
        from: query.from ?? null,
        to: query.to ?? null,
      });
    },
  );

  app.get(
    "/api/v1/waybills/:waybillNo/delivery-windows",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      return { items: await deliveryWindows.list(tenantId, params.waybillNo) };
    },
  );

  app.post(
    "/api/v1/waybills/:waybillNo/delivery-windows",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      const input = parseBody(CreateDeliveryWindowInputSchema, request.body);
      await requireWaybill(tenantId, params.waybillNo);
      const window = await deliveryWindows.create(tenantId, params.waybillNo, input);
      reply.code(201);
      return window;
    },
  );

  app.delete(
    "/api/v1/waybills/:waybillNo/delivery-windows/:id",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string; id: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      // Keep malformed ids out of the uuid comparison in postgres.
      if (!IdSchema.safeParse(params.id).success) throw new AppError("NOT_FOUND", "delivery window not found");
      const removed = await deliveryWindows.remove(tenantId, params.waybillNo, params.id);
      if (!removed) throw new AppError("NOT_FOUND", "delivery window not found");
      reply.code(204);
      return null;
    },
  );
}

export type { Waybill };
