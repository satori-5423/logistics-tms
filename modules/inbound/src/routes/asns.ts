import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { AsnService, CreateAsnInputSchema, ListAsnsQuerySchema, ReceiveAsnInputSchema } from "../asns.ts";

export function registerAsnRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const asns = new AsnService(ctx.db, (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids), ctx.events);

  app.get(
    "/api/v1/inbound/asns",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListAsnsQuerySchema, request.query);
      const items = await asns.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/asns",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateAsnInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      for (const itemId of new Set(input.lines.map((line) => line.itemId))) {
        const item = await ctx.ports.mdm.getItem(tenantId, itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId });
      }
      const asn = await asns.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "asn.create",
        entity: "asn",
        entityId: asn.id,
        data: { asnNo: asn.asnNo, lineCount: asn.lineCount },
      });
      reply.code(201);
      return asn;
    },
  );

  app.get(
    "/api/v1/inbound/asns/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const asn = await asns.get(tenantId, id);
      if (!asn) throw new AppError("NOT_FOUND", "asn not found");
      return asn;
    },
  );

  app.post(
    "/api/v1/inbound/asns/:id/receive",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(ReceiveAsnInputSchema, request.body);
      const asn = await asns.receive(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "asn.receive",
        entity: "asn",
        entityId: asn.id,
        data: { lines: input.lines.length },
      });
      return asn;
    },
  );

  app.patch(
    "/api/v1/inbound/asns/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const asn = await asns.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "asn.cancel",
        entity: "asn",
        entityId: asn.id,
      });
      return asn;
    },
  );
}
