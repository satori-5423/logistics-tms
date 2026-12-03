import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreateCycleCountInputSchema, CycleCountService, ListCycleCountsQuerySchema, UpdateCycleCountLineInputSchema } from "../cycle-counts.ts";

export function registerCycleCountRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const cycleCounts = new CycleCountService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );

  app.get(
    "/api/v1/inbound/cycle-counts",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListCycleCountsQuerySchema, request.query);
      const items = await cycleCounts.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/cycle-counts",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCycleCountInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const count = await cycleCounts.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.create",
        entity: "cycle_count",
        entityId: count.id,
        data: { warehouseId: count.warehouseId, lines: count.lineCount },
      });
      reply.code(201);
      return count;
    },
  );

  app.get(
    "/api/v1/inbound/cycle-counts/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const count = await cycleCounts.get(tenantId, id);
      if (!count) throw new AppError("NOT_FOUND", "cycle count not found");
      return count;
    },
  );

  app.patch(
    "/api/v1/inbound/cycle-counts/:id/lines/:lineId",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string; lineId: string };
      const id = parseBody(IdSchema, params.id);
      const lineId = parseBody(IdSchema, params.lineId);
      const input = parseBody(UpdateCycleCountLineInputSchema, request.body);
      const count = await cycleCounts.updateLine(tenantId, id, lineId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.count",
        entity: "cycle_count",
        entityId: count.id,
        data: { lineId, countedQuantity: input.countedQuantity },
      });
      return count;
    },
  );

  app.post(
    "/api/v1/inbound/cycle-counts/:id/submit",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const count = await cycleCounts.submit(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.submit",
        entity: "cycle_count",
        entityId: count.id,
      });
      return count;
    },
  );

  app.post(
    "/api/v1/inbound/cycle-counts/:id/approve",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const count = await cycleCounts.approve(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.approve",
        entity: "cycle_count",
        entityId: count.id,
      });
      return count;
    },
  );

  app.post(
    "/api/v1/inbound/cycle-counts/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const count = await cycleCounts.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "cycle_count.cancel",
        entity: "cycle_count",
        entityId: count.id,
      });
      return count;
    },
  );
}
