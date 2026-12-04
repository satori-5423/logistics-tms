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
  CreateLaborShiftInputSchema,
  LaborHoursQuerySchema,
  LaborShiftService,
  ListLaborShiftsQuerySchema,
  UpdateLaborShiftInputSchema,
} from "../labor.ts";

export function registerLaborRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const labor = new LaborShiftService(ctx.db);

  app.get(
    "/api/v1/inbound/labor-shifts",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ListLaborShiftsQuerySchema, request.query);
      const items = await labor.list(tenantId, query);
      return { items };
    },
  );

  app.post(
    "/api/v1/inbound/labor-shifts",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const principal = principalOf(request);
      const input = parseBody(CreateLaborShiftInputSchema, request.body);
      const warehouse = await ctx.ports.mdm.getWarehouse(tenantId, input.warehouseId);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      const shift = await labor.create(tenantId, principal.userId, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "labor_shift.create",
        entity: "labor_shift",
        entityId: shift.id,
        data: { warehouseId: shift.warehouseId, workerName: shift.workerName },
      });
      reply.code(201);
      return shift;
    },
  );

  app.patch(
    "/api/v1/inbound/labor-shifts/:id",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      const input = parseBody(UpdateLaborShiftInputSchema, request.body);
      const shift = await labor.update(tenantId, id, input);
      await ctx.ports.audit.record({
        tenantId,
        action: "labor_shift.update",
        entity: "labor_shift",
        entityId: shift.id,
      });
      return shift;
    },
  );

  app.delete(
    "/api/v1/inbound/labor-shifts/:id",
    { preHandler: [requirePermission("warehouse:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const params = request.params as { id: string };
      const id = parseBody(IdSchema, params.id);
      await labor.delete(tenantId, id);
      await ctx.ports.audit.record({
        tenantId,
        action: "labor_shift.delete",
        entity: "labor_shift",
        entityId: id,
      });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/inbound/labor-hours",
    { preHandler: [requirePermission("warehouse:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(LaborHoursQuerySchema, request.query);
      const items = await labor.hours(tenantId, query);
      return { items };
    },
  );
}
