import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { CreateReplenishmentRuleInputSchema, ListReplenishmentRulesQuerySchema, ReplenishmentService, ReplenishmentSuggestionsQuerySchema, toReplenishmentRuleFilter, UpdateReplenishmentRuleInputSchema } from "../replenishment.ts";

export function registerReplenishmentRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const replenishment = new ReplenishmentService(ctx.db, (tenantId, ids) =>
    ctx.ports.mdm.itemNames(tenantId, ids),
  );

  app.get(
    "/api/v1/inbound/replenishment-rules",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListReplenishmentRulesQuerySchema, request.query);
      const items = await replenishment.list(tenantId, toReplenishmentRuleFilter(query));
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/replenishment-rules",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateReplenishmentRuleInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const item = await ctx.ports.mdm.getItem(tenantId, input.itemId);
      if (!item) throw new AppError("NOT_FOUND", "item not found");
      const rule = await replenishment.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "replenishment_rule.create",
        entity: "replenishment_rule",
        entityId: rule.id,
        data: { warehouseId: rule.warehouseId, itemId: rule.itemId, minQty: rule.minQty, maxQty: rule.maxQty },
      });
      reply.code(201);
      return rule;
    },
  );

  app.patch(
    "/api/v1/inbound/replenishment-rules/:id",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(UpdateReplenishmentRuleInputSchema, request.body);
      const rule = await replenishment.update(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "replenishment_rule.update",
        entity: "replenishment_rule",
        entityId: rule.id,
        data: { minQty: rule.minQty, maxQty: rule.maxQty, active: rule.active },
      });
      return rule;
    },
  );

  app.patch(
    "/api/v1/inbound/replenishment-rules/:id/archive",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const rule = await replenishment.archive(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "replenishment_rule.archive",
        entity: "replenishment_rule",
        entityId: rule.id,
      });
      return rule;
    },
  );

  app.get(
    "/api/v1/inbound/replenishment/suggestions",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ReplenishmentSuggestionsQuerySchema, request.query);
      const items = await replenishment.suggestions(tenantId, query.warehouseId);
      return { items };
    },
  );
}
