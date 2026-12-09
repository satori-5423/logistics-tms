import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import {
  AppError,
  ConfirmShipmentLinesInputSchema,
  SetShipmentLinesInputSchema,
} from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import { buildHandover, handoverCsv, type HandoverManifest } from "./handover.ts";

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
}
