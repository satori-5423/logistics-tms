import type { FastifyInstance } from "fastify";
import type { ModuleContext, Waybill } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission, tenantOf } from "@logistics/module-platform";
import { CarrierScorecardQuerySchema, CarrierScorecardService } from "./carrier-scorecard.ts";
import type { CarrierPolicy, CarrierPolicyInput } from "./carrier-selection.ts";
import { CarrierPolicyInputSchema } from "./carrier-selection.ts";
import { CreateDeliveryWindowInputSchema, DeliveryWindowService } from "./delivery-window.ts";
import { LateDeliveryWindowsQuerySchema } from "./delivery-window.ts";
import type { WaybillService } from "./waybill-service.ts";
import {
  CreateWaybillStopsInputSchema,
  UpdateStopStatusInputSchema,
  WaybillStopService,
} from "./waybill-stops.ts";
import { OptimizeRouteInputSchema, optimizeRoute } from "./route-optimizer.ts";
import { EvaluateLoadPlanInputSchema, evaluateLoadPlan } from "./load-plan.ts";
import { ConsolidationPlanInputSchema, planConsolidation } from "./consolidation-plan.ts";
import { DistanceMatrixInputSchema, distanceMatrix } from "./distance-matrix.ts";
import {
  CreatePickupProofInputSchema,
  PickupProofService,
} from "./pickup-proof.ts";
import { CreateCustomsDocumentInputSchema, CustomsDocumentService } from "./customs-documents.ts";
import { AssignDriverInputSchema } from "./waybill-service.ts";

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
  const stops = new WaybillStopService(ctx.db);
  const pickup = new PickupProofService(ctx.db, ctx.ports.files, ctx.ports.audit);
  const customsDocuments = new CustomsDocumentService(ctx.db, ctx.ports.files);

  /** Wraps a route param lookup into a 404 when the id is not a uuid. */
  function stopIdOrNotFound(raw: string): string {
    if (!IdSchema.safeParse(raw).success) throw new AppError("NOT_FOUND", "stop not found");
    return raw;
  }

  /** Delivery window routes are nested under a waybill, so it must exist. */
  async function requireWaybill(tenantId: string, waybillNo: string): Promise<void> {
    const waybill = await ctx.ports.transport.getByWaybillNo(tenantId, waybillNo);
    if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
  }

  app.get("/api/v1/waybills", { preHandler: [requirePermission("transport:read")] }, async (request) => {
    const items = await service.list(tenantOf(request));
    return { items };
  });

  app.patch(
    "/api/v1/waybills/:id/driver",
    { preHandler: [requirePermission("transport:write")] },
    async (request) => {
      const params = request.params as { id: string };
      const tenantId = tenantOf(request);
      if (!IdSchema.safeParse(params.id).success) throw new AppError("NOT_FOUND", "waybill not found");
      const input = parseBody(AssignDriverInputSchema, request.body);
      const waybill = await service.assignDriver(tenantId, params.id, input.driverUserId);
      if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");
      return waybill;
    },
  );

  app.get(
    "/api/v1/driver/waybills",
    { preHandler: [requirePermission("driver:read")] },
    async (request) => {
      const principal = principalOf(request);
      return { items: await service.listForDriver(principal.tenantId, principal.userId) };
    },
  );

  app.get(
    "/api/v1/waybills/:waybillNo/driver",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      return { driverUserId: await service.getDriverUserId(tenantId, params.waybillNo) };
    },
  );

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
    "/api/v1/transport/delivery-windows/late",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const query = parseQuery(LateDeliveryWindowsQuerySchema, request.query);
      const asOf = query.asOf ?? new Date().toISOString();
      return { asOf, items: await deliveryWindows.late(tenantOf(request), asOf) };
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

  app.get(
    "/api/v1/waybills/:waybillNo/stops",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      return { items: await stops.list(tenantId, params.waybillNo) };
    },
  );

  app.post(
    "/api/v1/waybills/:waybillNo/stops",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      const input = parseBody(CreateWaybillStopsInputSchema, request.body);
      await requireWaybill(tenantId, params.waybillNo);
      const created = await stops.create(tenantId, params.waybillNo, input);
      reply.code(201);
      return created.batch ? { items: created.items } : created.items[0];
    },
  );

  app.patch(
    "/api/v1/waybills/:waybillNo/stops/:stopId/status",
    { preHandler: [requirePermission("transport:write")] },
    async (request) => {
      const params = request.params as { waybillNo: string; stopId: string };
      const tenantId = tenantOf(request);
      const input = parseBody(UpdateStopStatusInputSchema, request.body);
      await requireWaybill(tenantId, params.waybillNo);
      return stops.updateStatus(tenantId, params.waybillNo, stopIdOrNotFound(params.stopId), input.status);
    },
  );

  app.delete(
    "/api/v1/waybills/:waybillNo/stops/:stopId",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string; stopId: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      const removed = await stops.remove(tenantId, params.waybillNo, stopIdOrNotFound(params.stopId));
      if (!removed) throw new AppError("NOT_FOUND", "stop not found");
      reply.code(204);
      return null;
    },
  );

  app.post(
    "/api/v1/transport/routes/optimize",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const input = parseBody(OptimizeRouteInputSchema, request.body);
      return optimizeRoute(input);
    },
  );

  app.post(
    "/api/v1/transport/load-plans/evaluate",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const input = parseBody(EvaluateLoadPlanInputSchema, request.body);
      return evaluateLoadPlan(input);
    },
  );

  app.post(
    "/api/v1/transport/consolidation-plan",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const input = parseBody(ConsolidationPlanInputSchema, request.body);
      return planConsolidation(input);
    },
  );

  app.post(
    "/api/v1/transport/distance-matrix",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const input = parseBody(DistanceMatrixInputSchema, request.body);
      return distanceMatrix(input.points);
    },
  );

  app.post(
    "/api/v1/transport/waybills/:waybillNo/pickup-code",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      const issued = await pickup.issueCode(tenantId, params.waybillNo, principalOf(request).userId);
      reply.code(201);
      return issued;
    },
  );

  app.post(
    "/api/v1/transport/waybills/:waybillNo/pickup-proof",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      const input = parseBody(CreatePickupProofInputSchema, request.body);
      await requireWaybill(tenantId, params.waybillNo);
      const proof = await pickup.recordProof(tenantId, params.waybillNo, input, principalOf(request).userId);
      reply.code(201);
      return proof;
    },
  );

  app.get(
    "/api/v1/transport/waybills/:waybillNo/pickup-proof",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      const proof = await pickup.getProof(tenantId, params.waybillNo);
      if (!proof) throw new AppError("NOT_FOUND", "pickup proof not found");
      return proof;
    },
  );

  app.get(
    "/api/v1/transport/waybills/:waybillNo/customs-documents",
    { preHandler: [requirePermission("transport:read")] },
    async (request) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      return { items: await customsDocuments.list(tenantId, params.waybillNo) };
    },
  );

  app.post(
    "/api/v1/transport/waybills/:waybillNo/customs-documents",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string };
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCustomsDocumentInputSchema, request.body);
      await requireWaybill(tenantId, params.waybillNo);
      const document = await customsDocuments.create(tenantId, params.waybillNo, input);
      reply.code(201);
      return document;
    },
  );

  app.delete(
    "/api/v1/transport/waybills/:waybillNo/customs-documents/:id",
    { preHandler: [requirePermission("transport:write")] },
    async (request, reply) => {
      const params = request.params as { waybillNo: string; id: string };
      const tenantId = tenantOf(request);
      await requireWaybill(tenantId, params.waybillNo);
      if (!IdSchema.safeParse(params.id).success) throw new AppError("NOT_FOUND", "customs document not found");
      const removed = await customsDocuments.remove(tenantId, params.waybillNo, params.id);
      if (!removed) throw new AppError("NOT_FOUND", "customs document not found");
      reply.code(204);
      return null;
    },
  );
}

export type { Waybill };
