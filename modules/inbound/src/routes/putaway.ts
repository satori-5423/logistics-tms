import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { DeleteItemZoneQuerySchema, ListItemZonesQuerySchema, PutawayService, PutawaySuggestionsQuerySchema, PutItemZoneInputSchema } from "../putaway.ts";

export function registerPutawayRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const putaway = new PutawayService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );

  app.get(
    "/api/v1/inbound/item-zones",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListItemZonesQuerySchema, request.query);
      const items = await putaway.listZones(tenantId, query);
      return { items };
    },
  );

  app.put(
    "/api/v1/inbound/item-zones",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const input = parseBody(PutItemZoneInputSchema, request.body);
      const item = await ctx.ports.mdm.getItem(tenantId, input.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      const rule = await putaway.putZone(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "item_zone.put",
        entity: "item_zone_rule",
        entityId: rule.itemId,
        data: { zone: rule.zone },
      });
      return rule;
    },
  );

  app.delete(
    "/api/v1/inbound/item-zones",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(DeleteItemZoneQuerySchema, request.query);
      await putaway.deleteZone(tenantId, query.itemId);
      await ctx.ports.audit.record({
        tenantId,
        action: "item_zone.delete",
        entity: "item_zone_rule",
        entityId: query.itemId,
      });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/inbound/putaway/suggestions",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(PutawaySuggestionsQuerySchema, request.query);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, query.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const item = await ctx.ports.mdm.getItem(tenantId, query.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      const items = await putaway.suggestions(
        tenantId,
        query.warehouseId,
        query.itemId,
        Number(query.quantity),
      );
      return { items };
    },
  );
}
