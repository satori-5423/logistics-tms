import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import {
  AppError,
  ConfirmShipmentLinesInputSchema,
  IdSchema,
  SetShipmentLinesInputSchema,
  ShipmentIdSchema,
  WarehouseIdSchema,
} from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { CrossDockPlanInputSchema, planCrossDock } from "./cross-dock-plan.ts";
import { buildHandover, handoverCsv, type HandoverManifest } from "./handover.ts";
import { PackingPlanInputSchema, planPacking } from "./packing-plan.ts";
import { PICK_WAVE_STATUSES, PickWaveService } from "./pick-wave-service.ts";

const CreatePickWaveInputSchema = z
  .object({
    warehouseId: WarehouseIdSchema,
    shipmentIds: z.array(ShipmentIdSchema).min(1).max(200),
  })
  .refine((input) => new Set(input.shipmentIds).size === input.shipmentIds.length, {
    message: "shipmentIds must be unique",
    path: ["shipmentIds"],
  });

const ListPickWavesQuerySchema = z.object({
  status: z.enum(PICK_WAVE_STATUSES).optional(),
  warehouseId: WarehouseIdSchema.optional(),
});

async function loadHandover(
  ctx: ModuleContext,
  tenantId: string,
  shipmentId: string,
): Promise<HandoverManifest> {
  const shipment = await ctx.ports.outbound.getShipment(tenantId, shipmentId);
  if (!shipment) throw new AppError("NOT_FOUND", "shipment not found");

  const [customerId, warehouse] = await Promise.all([
    ctx.ports.orders.getOrderCustomer(tenantId, shipment.orderId),
    ctx.ports.mdm.getWarehouse(tenantId, shipment.warehouseId),
  ]);
  const customer = customerId ? await ctx.ports.mdm.getCustomer(tenantId, customerId) : null;
  return buildHandover(shipment, { customerId, customer, warehouse });
}

export function registerOutboundRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get("/api/v1/shipments", { preHandler: [requirePermission("warehouse:read")] }, async (request) => {
    const items = await ctx.ports.outbound.list(tenantOf(request));
    return { items };
  });

  app.get("/api/v1/shipments/:id", { preHandler: [requirePermission("warehouse:read")] }, async (request) => {
    const params = request.params as { id: string };
    const shipment = await ctx.ports.outbound.getShipment(tenantOf(request), params.id);
    if (!shipment) throw new AppError("NOT_FOUND", "shipment not found");
    return shipment;
  });

  app.get(
    "/api/v1/shipments/:id/lines",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const params = request.params as { id: string };
      const tenantId = tenantOf(request);
      const items = await ctx.ports.outbound.listLines(tenantId, params.id);
      if (items.length === 0) {
        // A shipment without lines is valid, so only pay for the extra lookup
        // when the empty result could also mean an unknown shipment.
        const shipment = await ctx.ports.outbound.getShipment(tenantId, params.id);
        if (!shipment) throw new AppError("NOT_FOUND", "shipment not found");
      }
      return { items };
    },
  );

  app.get(
    "/api/v1/shipments/:id/handover",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const params = request.params as { id: string };
      return loadHandover(ctx, tenantOf(request), params.id);
    },
  );

  app.get(
    "/api/v1/shipments/:id/handover.csv",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request, reply) => {
      const params = request.params as { id: string };
      const manifest = await loadHandover(ctx, tenantOf(request), params.id);
      // The BOM keeps non-ASCII customer names readable in spreadsheet tools.
      reply.header("content-type", "text/csv; charset=utf-8");
      reply.header("content-disposition", `attachment; filename="handover-${manifest.shipmentId}.csv"`);
      return reply.send(`\uFEFF${handoverCsv(manifest)}`);
    },
  );

  app.put(
    "/api/v1/shipments/:id/lines",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const params = request.params as { id: string };
      const input = parseBody(SetShipmentLinesInputSchema, request.body);
      return ctx.ports.outbound.setShipmentLines(tenantOf(request), params.id, input.lines);
    },
  );

  app.post(
    "/api/v1/shipments/:id/pick",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const params = request.params as { id: string };
      const input = parseBody(ConfirmShipmentLinesInputSchema, request.body);
      return ctx.ports.outbound.confirmPick(tenantOf(request), params.id, input.lines);
    },
  );

  app.post(
    "/api/v1/shipments/:id/pack",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const params = request.params as { id: string };
      const input = parseBody(ConfirmShipmentLinesInputSchema, request.body);
      return ctx.ports.outbound.confirmPack(tenantOf(request), params.id, input.lines);
    },
  );

  app.post(
    "/api/v1/shipments/:id/dispatch",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const params = request.params as { id: string };
      await ctx.ports.outbound.markDispatched(tenantOf(request), params.id);
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/outbound/packing-plan",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const input = parseBody(PackingPlanInputSchema, request.body);
      return planPacking(input);
    },
  );

  app.post(
    "/api/v1/outbound/cross-dock-plan",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const input = parseBody(CrossDockPlanInputSchema, request.body);
      return planCrossDock(input);
    },
  );

  const pickWaves = new PickWaveService(ctx.db);

  app.get(
    "/api/v1/pick-waves",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const query = parseQuery(ListPickWavesQuerySchema, request.query);
      const items = await pickWaves.list(tenantOf(request), query);
      return { items };
    },
  );

  app.post(
    "/api/v1/pick-waves",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreatePickWaveInputSchema, request.body);
      const wave = await pickWaves.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "pick_wave.create",
        entity: "pick_wave",
        entityId: wave.id,
        data: { warehouseId: input.warehouseId, shipmentIds: input.shipmentIds },
      });
      reply.code(201);
      return wave;
    },
  );

  app.get(
    "/api/v1/pick-waves/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const wave = await pickWaves.get(tenantOf(request), id);
      if (!wave) throw new AppError("NOT_FOUND", "pick wave not found");
      return wave;
    },
  );

  app.post(
    "/api/v1/pick-waves/:id/start",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const wave = await pickWaves.start(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "pick_wave.start",
        entity: "pick_wave",
        entityId: wave.id,
        data: { status: wave.status },
      });
      return wave;
    },
  );

  app.post(
    "/api/v1/pick-waves/:id/complete",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const wave = await pickWaves.complete(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "pick_wave.complete",
        entity: "pick_wave",
        entityId: wave.id,
        data: { status: wave.status },
      });
      return wave;
    },
  );

  app.patch(
    "/api/v1/pick-waves/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const wave = await pickWaves.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "pick_wave.cancel",
        entity: "pick_wave",
        entityId: wave.id,
        data: { status: wave.status },
      });
      return wave;
    },
  );
}
