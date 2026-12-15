import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreateKitInputSchema, KitOperationInputSchema, KitService, UpdateKitInputSchema } from "../kits.ts";

export function registerKitRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const kits = new KitService(ctx.db, (tenantId, ids) => ctx.ports.mdm.itemNames(tenantId, ids), ctx.events);

  app.get(
    "/api/v1/inbound/kits",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const items = await kits.list(tenantId);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/kits",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateKitInputSchema, request.body);
      const kitItem = await ctx.ports.mdm.getItem(tenantId, input.kitItemId);
      if (!kitItem) throw new AppError("NOT_FOUND", "kit item not found");
      for (const component of input.components) {
        const item = await ctx.ports.mdm.getItem(tenantId, component.itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId: component.itemId });
      }
      const kit = await kits.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "kit.create",
        entity: "kit",
        entityId: kit.id,
        data: { kitItemId: kit.kitItemId, components: kit.components.length },
      });
      reply.code(201);
      return kit;
    },
  );

  app.patch(
    "/api/v1/inbound/kits/:id",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(UpdateKitInputSchema, request.body);
      for (const component of input.components) {
        const item = await ctx.ports.mdm.getItem(tenantId, component.itemId);
        if (!item) throw new AppError("NOT_FOUND", "item not found", { itemId: component.itemId });
      }
      const kit = await kits.update(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "kit.update",
        entity: "kit",
        entityId: kit.id,
        data: { components: kit.components.length },
      });
      return kit;
    },
  );

  app.post(
    "/api/v1/inbound/kits/:id/assemble",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(KitOperationInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const result = await kits.assemble(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "kit.assemble",
        entity: "kit",
        entityId: result.kit.id,
        data: { warehouseId: input.warehouseId, quantity: input.quantity },
      });
      return result;
    },
  );

  app.post(
    "/api/v1/inbound/kits/:id/disassemble",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(KitOperationInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const result = await kits.disassemble(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "kit.disassemble",
        entity: "kit",
        entityId: result.kit.id,
        data: { warehouseId: input.warehouseId, quantity: input.quantity },
      });
      return result;
    },
  );
}
