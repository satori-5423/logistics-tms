import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreateReturnInputSchema, DisposeReturnInputSchema, ListReturnsQuerySchema, ReturnReceiptService } from "../returns.ts";

export function registerReturnRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const returns = new ReturnReceiptService(
    ctx.db,
    (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids),
    ctx.events,
  );

  app.get(
    "/api/v1/inbound/returns",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListReturnsQuerySchema, request.query);
      const items = await returns.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/returns",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateReturnInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      if (input.customerId) {
        const customer = await ctx.ports.mdm.getCustomer(tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }
      for (const itemId of new Set(input.lines.map((line) => line.itemId))) {
        const item = await ctx.ports.mdm.getItem(tenantId, itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId });
      }
      const receipt = await returns.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "return_receipt.create",
        entity: "return_receipt",
        entityId: receipt.id,
        data: { returnNo: receipt.returnNo, lineCount: receipt.lineCount },
      });
      reply.code(201);
      return receipt;
    },
  );

  app.get(
    "/api/v1/inbound/returns/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const receipt = await returns.get(tenantId, id);
      if (!receipt) throw new AppError("NOT_FOUND", "return receipt not found");
      return receipt;
    },
  );

  app.post(
    "/api/v1/inbound/returns/:id/dispose",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(DisposeReturnInputSchema, request.body);
      const receipt = await returns.dispose(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "return_receipt.dispose",
        entity: "return_receipt",
        entityId: receipt.id,
        data: { lines: input.lines.length },
      });
      return receipt;
    },
  );
}
