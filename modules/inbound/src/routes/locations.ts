import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, IdSchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { AssignStockLocationInputSchema, CreateLocationInputSchema, ListLocationsQuerySchema, LocationService, UpdateLocationInputSchema } from "../locations.ts";

export function registerLocationRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const locations = new LocationService(ctx.db);

  app.get(
    "/api/v1/inbound/locations",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListLocationsQuerySchema, request.query);
      const items = await locations.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/locations",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateLocationInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const location = await locations.create(tenantId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "location.create",
        entity: "location",
        entityId: location.id,
        data: { warehouseId: location.warehouseId, code: location.code },
      });
      reply.code(201);
      return location;
    },
  );

  app.patch(
    "/api/v1/inbound/locations/:id",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(UpdateLocationInputSchema, request.body);
      const location = await locations.update(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "location.update",
        entity: "location",
        entityId: location.id,
        data: { code: location.code, active: location.active },
      });
      return location;
    },
  );

  app.post(
    "/api/v1/inbound/stock/:stockId/location",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { stockId: string };
      const stockId = parseBody(IdSchema, params.stockId);
      const input = parseBody(AssignStockLocationInputSchema, request.body);
      const result = await locations.assignStock(tenantId, stockId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "stock.location_assign",
        entity: "stock",
        entityId: result.stockId,
        data: { locationId: result.locationId },
      });
      return result;
    },
  );
}
