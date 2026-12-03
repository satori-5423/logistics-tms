import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { MdmRepository } from "../repository.ts";
import { CreateHolidayInput, UpdateHolidayInput, HolidayListQuery, type HolidayFilters } from "../schemas.ts";
import { parseId, isUniqueViolation, recordAudit } from "./shared.ts";

export function registerHolidayRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.get(
    "/api/v1/mdm/holidays",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(HolidayListQuery, request.query);
      if (query.from && query.to && query.from > query.to) {
        throw new AppError("VALIDATION_FAILED", "from must not be after to");
      }
      const filters: HolidayFilters = {
        ...(query.region ? { region: query.region } : {}),
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
      };
      const items = await repository.listHolidays(tenantId, filters);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/holidays",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateHolidayInput, request.body);
      let holiday;
      try {
        holiday = await repository.createHoliday(tenantId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "holiday already exists for this region and date");
        }
        throw error;
      }
      await recordAudit(ctx, request, "holiday.create", "holiday", holiday.id, {
        region: holiday.region,
        date: holiday.date,
        name: holiday.name,
      });
      reply.code(201);
      return holiday;
    },
  );

  app.patch(
    "/api/v1/mdm/holidays/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateHolidayInput, request.body);
      let holiday;
      try {
        holiday = await repository.updateHoliday(tenantId, id, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "holiday already exists for this region and date");
        }
        throw error;
      }
      if (!holiday) throw new AppError("NOT_FOUND", "holiday not found");
      await recordAudit(ctx, request, "holiday.update", "holiday", id, {
        fields: Object.keys(input),
      });
      return holiday;
    },
  );

  app.delete(
    "/api/v1/mdm/holidays/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const deleted = await repository.deleteHoliday(tenantId, id);
      if (!deleted) throw new AppError("NOT_FOUND", "holiday not found");
      await recordAudit(ctx, request, "holiday.delete", "holiday", id, {});
      return { ok: true };
    },
  );
}
