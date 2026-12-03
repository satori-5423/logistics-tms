import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, formatReference } from "@logistics/contracts";
import { parseBody, requirePermission, tenantOf } from "@logistics/module-platform";
import { MdmRepository, mapWarehouse } from "../repository.ts";
import { CreateWarehouseInput, UpdateWarehouseInput } from "../schemas.ts";
import { parseId, isUniqueViolation, recordAudit } from "./shared.ts";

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

  app.post(
    "/api/v1/mdm/warehouses",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateWarehouseInput, request.body);
      const code =
        input.code ?? formatReference("WH", new Date().getUTCFullYear(), await ctx.ports.reference.next(tenantId, "warehouse"));
      const { rows } = await db.query(
        `insert into mdm.warehouse (id, tenant_id, code, name, city, address)
         values ($1, $2, $3, $4, $5, $6) returning *`,
        [randomUUID(), tenantId, code, input.name, input.city, input.address ?? null],
      );
      reply.code(201);
      return mapWarehouse(rows[0]!);
    },
  );

  app.patch(
    "/api/v1/mdm/warehouses/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateWarehouseInput, request.body);
      let warehouse;
      try {
        warehouse = await repository.updateWarehouse(tenantId, id, input);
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
      const warehouse = await repository.archiveWarehouse(tenantId, id);
      if (!warehouse) throw new AppError("NOT_FOUND", "warehouse not found");
      await recordAudit(ctx, request, "warehouse.archive", "warehouse", id, { active: false });
      return { ok: true };
    },
  );
}
