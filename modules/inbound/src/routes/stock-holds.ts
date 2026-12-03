import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreateStockHoldInputSchema, ListStockHoldsQuerySchema, StockHoldService } from "../stock-holds.ts";

export function registerStockHoldRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const stockHolds = new StockHoldService(ctx.db, (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids));

  app.get(
    "/api/v1/inbound/stock-holds",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListStockHoldsQuerySchema, request.query);
      const items = await stockHolds.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/stock/:stockId/holds",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const params = request.params as { stockId: string };
      const stockId = parseBody(IdSchema, params.stockId);
      const input = parseBody(CreateStockHoldInputSchema, request.body);
      const hold = await stockHolds.create(tenantId, stockId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_hold.create",
        entity: "stock_hold",
        entityId: hold.id,
        data: { stockId: hold.stockId, quantity: hold.quantity, reason: hold.reason },
      });
      reply.code(201);
      return hold;
    },
  );

  app.post(
    "/api/v1/inbound/stock-holds/:id/release",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const hold = await stockHolds.release(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_hold.release",
        entity: "stock_hold",
        entityId: hold.id,
      });
      return hold;
    },
  );
}
