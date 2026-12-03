import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, ReceiveStockInputSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { BatchTraceParamSchema, BatchTraceService } from "../batch-traceability.ts";
import { StockListQuerySchema } from "../locations.ts";
import { ReceiveBySkuInputSchema } from "../receive-by-sku.ts";
import { listStockIn, releaseExpiredAllocations } from "../stock-service.ts";

export function registerStockRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const batchTrace = new BatchTraceService(
    ctx.db,
    (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids),
    ctx.ports.outbound,
    ctx.ports.tracking,
  );

  app.get("/api/v1/stock", { preHandler: [requirePermission("warehouse:read")] }, async (request) => {
    const tenantId = tenantOf(request);
    const query = parseQuery(StockListQuerySchema, request.query);
    const items = await listStockIn(
      ctx.db,
      (tenantIdValue, ids) => ctx.ports.mdm.itemNames(tenantIdValue, ids),
      tenantId,
      query.warehouseId,
      query.locationId,
    );
    return { items };
  });

  app.post(
    "/api/v1/inbound/allocations/release-expired",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const released = await releaseExpiredAllocations(ctx.db, tenantId);
      await ctx.ports.audit.record({
        tenantId,
        action: "allocation.release_expired",
        entity: "allocation",
        data: released,
      });
      return released;
    },
  );

  app.get(
    "/api/v1/inbound/traceability/:batch",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = parseBody(BatchTraceParamSchema, request.params);
      const trace = await batchTrace.trace(tenantId, params.batch);
      if (!trace) throw new AppError("NOT_FOUND", "batch not found");
      return trace;
    },
  );

  app.post(
    "/api/v1/stock/receive",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(ReceiveStockInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const item = await ctx.ports.mdm.getItem(tenantId, input.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      const stock = await ctx.ports.stock.receiveStock({
        tenantId,
        warehouseId: input.warehouseId,
        itemId: input.itemId,
        quantity: input.quantity,
        ...(input.batch ? { batch: input.batch } : {}),
        ...(input.expiryDate ? { expiryDate: input.expiryDate } : {}),
      });
      await ctx.ports.audit.record({
        tenantId,
        action: "stock.receive",
        entity: "stock",
        entityId: stock.id,
        data: { quantity: input.quantity },
      });
      reply.code(201);
      return stock;
    },
  );

  app.post(
    "/api/v1/inbound/receive-by-sku",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(ReceiveBySkuInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const item = await ctx.ports.mdm.getItemBySku(tenantId, input.sku);
      if (!item) throw new AppError("NOT_FOUND", "item not found for sku", { sku: input.sku });
      const stock = await ctx.ports.stock.receiveStock({
        tenantId,
        warehouseId: input.warehouseId,
        itemId: item.id,
        quantity: input.quantity,
        ...(input.batch ? { batch: input.batch } : {}),
        ...(input.expiryDate ? { expiryDate: input.expiryDate } : {}),
      });
      await ctx.ports.audit.record({
        tenantId,
        action: "stock.receive_by_sku",
        entity: "stock",
        entityId: stock.id,
        data: { sku: item.sku, quantity: input.quantity },
      });
      reply.code(201);
      return stock;
    },
  );
}
