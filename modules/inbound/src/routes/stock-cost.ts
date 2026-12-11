import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requirePermission,
  tenantOf,
} from "@logistics/module-platform";
import {
  SetStockCostInputSchema,
  StockCostService,
  StockValuationQuerySchema,
} from "../stock-cost.ts";

export function registerStockCostRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const stockCost = new StockCostService(ctx.db);

  app.put(
    "/api/v1/inbound/stock/:stockId/cost",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const params = request.params as { stockId: string };
      const stockIdResult = IdSchema.safeParse(params.stockId);
      if (!stockIdResult.success) throw new AppError("NOT_FOUND", "stock not found");
      const input = parseBody(SetStockCostInputSchema, request.body);
      const cost = await stockCost.setCost(tenantId, stockIdResult.data, input, principal.userId);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock_cost.set",
        entity: "stock_cost",
        entityId: cost.stockId,
        data: { stockId: cost.stockId, unitCost: cost.unitCost, currency: cost.currency },
      });
      return cost;
    },
  );

  app.get(
    "/api/v1/inbound/stock-valuation",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(StockValuationQuerySchema, request.query);
      if (query.warehouseId) {
        const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, query.warehouseId);
        if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      }
      return stockCost.valuation(tenantId, query);
    },
  );
}
