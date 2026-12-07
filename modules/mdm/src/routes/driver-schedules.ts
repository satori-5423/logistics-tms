import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  parseBody, parseQuery, principalOf, requirePermission, tenantOf, withTransaction,
} from "@logistics/module-platform";
import { MdmRepository } from "../repository.ts";
import {
  CreateDriverScheduleInput, DriverScheduleListQuery, UpdateDriverScheduleInput,
  type DriverScheduleFilters,
} from "../schemas.ts";
import { parseId, recordAudit } from "./shared.ts";

function assertScheduleWindow(startsAt: string, endsAt: string): void {
  if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
    throw new AppError("VALIDATION_FAILED", "endsAt must be after startsAt");
  }
}

export function registerDriverScheduleRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.post(
    "/api/v1/mdm/driver-schedules",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const input = parseBody(CreateDriverScheduleInput, request.body);
      const schedule = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        const driver = await txRepository.lockDriver(tenantId, input.driverId);
        if (!driver) throw new AppError("NOT_FOUND", "driver not found");
        if (!driver.active) throw new AppError("CONFLICT", "driver is archived");
        const overlaps = await txRepository.hasDriverScheduleOverlap(
          tenantId, input.driverId, input.startsAt, input.endsAt,
        );
        if (overlaps) throw new AppError("CONFLICT", "driver schedule overlaps an existing schedule");
        return txRepository.createDriverSchedule(tenantId, input, principal.userId);
      });
      await recordAudit(ctx, request, "driver_schedule.create", "driver_schedule", schedule.id, {
        driverId: schedule.driverId,
        startsAt: schedule.startsAt,
        endsAt: schedule.endsAt,
      });
      reply.code(201);
      return schedule;
    },
  );

  app.get(
    "/api/v1/mdm/driver-schedules",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(DriverScheduleListQuery, request.query);
      if (query.from && query.to && new Date(query.from).getTime() > new Date(query.to).getTime()) {
        throw new AppError("VALIDATION_FAILED", "from must not be after to");
      }
      const filters: DriverScheduleFilters = {
        ...(query.driverId ? { driverId: query.driverId } : {}),
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
      };
      return { items: await repository.listDriverSchedules(tenantId, filters) };
    },
  );

  app.patch(
    "/api/v1/mdm/driver-schedules/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateDriverScheduleInput, request.body);
      const result = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        const existing = await txRepository.getDriverSchedule(tenantId, id);
        if (!existing) throw new AppError("NOT_FOUND", "driver schedule not found");
        await txRepository.lockDriver(tenantId, existing.driverId);
        const startsAt = input.startsAt ?? existing.startsAt;
        const endsAt = input.endsAt ?? existing.endsAt;
        const note = input.note !== undefined ? input.note : existing.note;
        assertScheduleWindow(startsAt, endsAt);
        const overlaps = await txRepository.hasDriverScheduleOverlap(
          tenantId, existing.driverId, startsAt, endsAt, id,
        );
        if (overlaps) throw new AppError("CONFLICT", "driver schedule overlaps an existing schedule");
        const updated = await txRepository.updateDriverSchedule(tenantId, id, { startsAt, endsAt, note });
        if (!updated) throw new AppError("NOT_FOUND", "driver schedule not found");
        return { schedule: updated, driverId: existing.driverId };
      });
      await recordAudit(ctx, request, "driver_schedule.update", "driver_schedule", id, {
        driverId: result.driverId,
        fields: Object.keys(input),
      });
      return result.schedule;
    },
  );

  app.delete(
    "/api/v1/mdm/driver-schedules/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const deleted = await repository.deleteDriverSchedule(tenantId, id);
      if (!deleted) throw new AppError("NOT_FOUND", "driver schedule not found");
      await recordAudit(ctx, request, "driver_schedule.delete", "driver_schedule", id, {
        driverId: deleted.driverId,
      });
      return { ok: true };
    },
  );
}
