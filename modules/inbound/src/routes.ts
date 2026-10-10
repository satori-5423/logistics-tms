import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, ReceiveStockInputSchema } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";

export function registerInboundRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get("/api/v1/stock", { preHandler: [requirePermission("warehouse:read")] }, async (request) => {
    const tenantId = tenantOf(request);
    const query = request.query as { warehouseId?: string };
    const items = await ctx.ports.stock.listStock(tenantId, query.warehouseId);
    return { items };
  });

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
}
