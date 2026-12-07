import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { ABC_DEFAULT_DAYS, ABC_MAX_DAYS, ItemAbcQuerySchema, ItemAbcService } from "../item-abc.ts";
import { StockAgingQuerySchema, StockAgingService } from "../stock-aging.ts";
import { WarehouseFlowQuerySchema, WarehouseFlowService } from "../warehouse-flow.ts";
import {
  WarehouseCapacityQuerySchema,
  WarehouseCapacityService,
} from "../warehouse-capacity.ts";

export function registerReportRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const stockAging = new StockAgingService(ctx.db, (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids));
  const itemAbc = new ItemAbcService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );
  const warehouseFlow = new WarehouseFlowService(ctx.db);
  const warehouseCapacity = new WarehouseCapacityService(ctx.db);

  app.get(
    "/api/v1/inbound/item-abc",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ItemAbcQuerySchema, request.query);
      const days = query.days === undefined ? ABC_DEFAULT_DAYS : Number(query.days);
      if (days > ABC_MAX_DAYS) {
        throw new AppError("VALIDATION_FAILED", `days must be between 1 and ${ABC_MAX_DAYS}`);
      }
      const items = await itemAbc.report(tenantId, query.warehouseId, days);
      return { items };
    },
  );

  app.get(
    "/api/v1/inbound/warehouse-capacity",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(WarehouseCapacityQuerySchema, request.query);
      if (query.warehouseId) {
        const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, query.warehouseId);
        if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      }
      return warehouseCapacity.report(tenantId, query);
    },
  );

  app.get(
    "/api/v1/inbound/warehouse-flow",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(WarehouseFlowQuerySchema, request.query);
      return warehouseFlow.report(tenantId, query);
    },
  );

  app.get(
    "/api/v1/inbound/stock-aging",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(StockAgingQuerySchema, request.query);
      const asOf = query.asOf ? new Date(query.asOf) : ctx.clock.now();
      return stockAging.report(tenantId, {
        ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
        asOf,
      });
    },
  );
}
