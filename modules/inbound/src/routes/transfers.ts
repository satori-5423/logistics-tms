import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreateTransferInputSchema, ListTransfersQuerySchema, TransferService } from "../transfers.ts";

export function registerTransferRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const transfers = new TransferService(
    ctx.db,
    (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids),
    ctx.events,
  );

  app.get(
    "/api/v1/inbound/transfers",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListTransfersQuerySchema, request.query);
      const items = await transfers.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/transfers",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateTransferInputSchema, request.body);
      for (const warehouseId of [input.fromWarehouseId, input.toWarehouseId]) {
        const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, warehouseId);
        if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found", { warehouseId });
      }
      for (const itemId of new Set(input.lines.map((line) => line.itemId))) {
        const item = await ctx.ports.mdm.getItem(tenantId, itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId });
      }
      const transfer = await transfers.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "transfer.create",
        entity: "transfer",
        entityId: transfer.id,
        data: { reference: transfer.reference, lines: transfer.lineCount },
      });
      reply.code(201);
      return transfer;
    },
  );

  app.get(
    "/api/v1/inbound/transfers/:id",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const transfer = await transfers.get(tenantId, id);
      if (!transfer) throw new AppError("NOT_FOUND", "transfer not found");
      return transfer;
    },
  );

  app.post(
    "/api/v1/inbound/transfers/:id/dispatch",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const transfer = await transfers.dispatch(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "transfer.dispatch",
        entity: "transfer",
        entityId: transfer.id,
        data: { fromWarehouseId: transfer.fromWarehouseId, toWarehouseId: transfer.toWarehouseId },
      });
      return transfer;
    },
  );

  app.post(
    "/api/v1/inbound/transfers/:id/receive",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const transfer = await transfers.receive(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "transfer.receive",
        entity: "transfer",
        entityId: transfer.id,
        data: { fromWarehouseId: transfer.fromWarehouseId, toWarehouseId: transfer.toWarehouseId },
      });
      return transfer;
    },
  );

  app.patch(
    "/api/v1/inbound/transfers/:id/cancel",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const transfer = await transfers.cancel(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "transfer.cancel",
        entity: "transfer",
        entityId: transfer.id,
      });
      return transfer;
    },
  );
}
