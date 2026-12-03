import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreateStockAdjustmentInputSchema, ListStockAdjustmentsQuerySchema, StockAdjustmentService } from "../stock-adjustments.ts";

export function registerStockAdjustmentRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const stockAdjustments = new StockAdjustmentService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );

  app.get(
    "/api/v1/inbound/stock-adjustments",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListStockAdjustmentsQuerySchema, request.query);
      const items = await stockAdjustments.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/stock-adjustments",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const input = parseBody(CreateStockAdjustmentInputSchema, request.body);
      const adjustment = await stockAdjustments.create(tenantId, input, principal.userId);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_adjustment.create",
        entity: "stock_adjustment",
        entityId: adjustment.id,
        data: { stockId: adjustment.stockId, delta: adjustment.delta, reason: adjustment.reason },
      });
      reply.code(201);
      return adjustment;
    },
  );

  app.post(
    "/api/v1/inbound/stock-adjustments/:id/approve",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const adjustment = await stockAdjustments.approve(tenantId, id, principal.userId);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_adjustment.approve",
        entity: "stock_adjustment",
        entityId: adjustment.id,
        data: { stockId: adjustment.stockId, delta: adjustment.delta },
      });
      return adjustment;
    },
  );

  app.post(
    "/api/v1/inbound/stock-adjustments/:id/reject",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const adjustment = await stockAdjustments.reject(tenantId, id, principal.userId);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_adjustment.reject",
        entity: "stock_adjustment",
        entityId: adjustment.id,
      });
      return adjustment;
    },
  );
}
