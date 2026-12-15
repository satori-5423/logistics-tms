import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, formatReference } from "@logistics/contracts";
import {
  parseBody, parseQuery, requirePermission, tenantOf, withTransaction,
} from "@logistics/module-platform";
import { MdmRepository, mapWarehouse } from "../repository.ts";
import { CreateWarehouseInput, CustomerAsOfQuery, UpdateWarehouseInput } from "../schemas.ts";
import {
  parseId, lookupId, isUniqueViolation, recordAudit, businessDateOf,
} from "./shared.ts";

export function registerWarehouseRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.get(
    "/api/v1/mdm/warehouses",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const { rows } = await db.query(
        `select * from mdm.warehouse where tenant_id = $1 order by created_at asc limit 200`,
        [tenantId],
      );
      return { items: rows.map(mapWarehouse) };
    },
  );

  app.get(
    "/api/v1/mdm/warehouses/:id",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = lookupId(request.params);
      if (!id) throw new AppError("NOT_FOUND", "warehouse not found");
      const query = parseQuery(CustomerAsOfQuery, request.query);
      const warehouse = query.asOf
        ? await repository.getWarehouseAsOf(tenantId, id, query.asOf)
        : await repository.getWarehouse(tenantId, id);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      return warehouse;
    },
  );

  app.post(
    "/api/v1/mdm/warehouses",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateWarehouseInput, request.body);
      const code =
        input.code ?? formatReference("WH", new Date().getUTCFullYear(), await ctx.ports.reference.next(tenantId, "warehouse"));
      const effectiveDate = businessDateOf(ctx.clock);
      const warehouse = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        return txRepository.createWarehouse(tenantId, input, code, effectiveDate);
      });
      reply.code(201);
      return warehouse;
    },
  );

  app.patch(
    "/api/v1/mdm/warehouses/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateWarehouseInput, request.body);
      const effectiveDate = businessDateOf(ctx.clock);
      let warehouse;
      try {
        warehouse = await withTransaction(ctx.db, async (client) => {
          const txRepository = new MdmRepository(client);
          return txRepository.updateWarehouse(tenantId, id, input, effectiveDate);
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new AppError("CONFLICT", "warehouse code already exists");
        throw error;
      }
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      await recordAudit(ctx, request, "warehouse.update", "warehouse", id, { fields: Object.keys(input) });
      return warehouse;
    },
  );

  app.post(
    "/api/v1/mdm/warehouses/:id/archive",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const effectiveDate = businessDateOf(ctx.clock);
      const warehouse = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        return txRepository.archiveWarehouse(tenantId, id, effectiveDate);
      });
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      await recordAudit(ctx, request, "warehouse.archive", "warehouse", id, { active: false });
      return { ok: true };
    },
  );
}
