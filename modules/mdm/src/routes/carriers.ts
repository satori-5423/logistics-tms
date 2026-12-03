import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, formatReference } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { MdmRepository, mapCarrier } from "../repository.ts";
import {
  CarrierRateListQuery, CreateCarrierInput, CreateCarrierRateInput, CreateServiceAreaInput,
  UpdateCarrierInput, UpdateCarrierRateInput, UpdateServiceAreaInput, ServiceAreaListQuery,
  type CarrierRateFilters, type ServiceAreaFilters,
} from "../schemas.ts";
import {
  parseId, parseAreaId, isUniqueViolation, recordAudit, assertValidityWindow, ensureActiveCarrier,
  ensureCarrierExists,
} from "./shared.ts";

export function registerCarrierRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.get(
    "/api/v1/mdm/carriers",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const { rows } = await db.query(
        `select * from mdm.carrier where tenant_id = $1 order by created_at asc limit 200`,
        [tenantId],
      );
      return { items: rows.map(mapCarrier) };
    },
  );

  app.post(
    "/api/v1/mdm/carriers",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCarrierInput, request.body);
      const code =
        input.code ?? formatReference("CAR", new Date().getUTCFullYear(), await ctx.ports.reference.next(tenantId, "carrier"));
      const { rows } = await db.query(
        `insert into mdm.carrier (id, tenant_id, code, name, service_level)
         values ($1, $2, $3, $4, $5) returning *`,
        [randomUUID(), tenantId, code, input.name, input.serviceLevel ?? "STANDARD"],
      );
      reply.code(201);
      return mapCarrier(rows[0]!);
    },
  );

  app.patch(
    "/api/v1/mdm/carriers/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateCarrierInput, request.body);
      let carrier;
      try {
        carrier = await repository.updateCarrier(tenantId, id, input);
      } catch (error) {
        if (isUniqueViolation(error)) throw new AppError("CONFLICT", "carrier code already exists");
        throw error;
      }
      if (!carrier) throw new AppError("NOT_FOUND", "carrier not found");
      await recordAudit(ctx, request, "carrier.update", "carrier", id, { fields: Object.keys(input) });
      return carrier;
    },
  );

  app.post(
    "/api/v1/mdm/carriers/:id/archive",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const carrier = await repository.archiveCarrier(tenantId, id);
      if (!carrier) throw new AppError("NOT_FOUND", "carrier not found");
      await recordAudit(ctx, request, "carrier.archive", "carrier", id, { active: false });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/mdm/carriers/:id/service-areas",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const carrierId = parseId(request.params);
      await ensureCarrierExists(repository, tenantId, carrierId);
      const query = parseQuery(ServiceAreaListQuery, request.query);
      const filters: ServiceAreaFilters = {
        ...(query.active === undefined ? {} : { active: query.active === "true" }),
      };
      const items = await repository.listServiceAreas(tenantId, carrierId, filters);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/carriers/:id/service-areas",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const carrierId = parseId(request.params);
      const input = parseBody(CreateServiceAreaInput, request.body);
      await ensureCarrierExists(repository, tenantId, carrierId);
      let area;
      try {
        area = await repository.createServiceArea(tenantId, carrierId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "service area already exists for this carrier");
        }
        throw error;
      }
      await recordAudit(ctx, request, "service_area.create", "service_area", area.id, {
        carrierId,
        city: area.city,
        region: area.region,
        radiusKm: area.radiusKm,
      });
      reply.code(201);
      return area;
    },
  );

  app.patch(
    "/api/v1/mdm/carriers/:id/service-areas/:areaId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const carrierId = parseId(request.params);
      const areaId = parseAreaId(request.params);
      const input = parseBody(UpdateServiceAreaInput, request.body);
      await ensureCarrierExists(repository, tenantId, carrierId);
      let area;
      try {
        area = await repository.updateServiceArea(tenantId, carrierId, areaId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "service area already exists for this carrier");
        }
        throw error;
      }
      if (!area) throw new AppError("NOT_FOUND", "service area not found");
      await recordAudit(ctx, request, "service_area.update", "service_area", areaId, {
        carrierId,
        fields: Object.keys(input),
      });
      return area;
    },
  );

  app.delete(
    "/api/v1/mdm/carriers/:id/service-areas/:areaId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const carrierId = parseId(request.params);
      const areaId = parseAreaId(request.params);
      await ensureCarrierExists(repository, tenantId, carrierId);
      const deleted = await repository.deleteServiceArea(tenantId, carrierId, areaId);
      if (!deleted) throw new AppError("NOT_FOUND", "service area not found");
      await recordAudit(ctx, request, "service_area.delete", "service_area", areaId, {
        carrierId,
      });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/mdm/carrier-rates",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(CarrierRateListQuery, request.query);
      const filters: CarrierRateFilters = {
        page: query.page ?? 1,
        pageSize: query.pageSize ?? 20,
        ...(query.carrierId ? { carrierId: query.carrierId } : {}),
        ...(query.originCity ? { originCity: query.originCity } : {}),
        ...(query.destinationCity ? { destinationCity: query.destinationCity } : {}),
        ...(query.serviceLevel ? { serviceLevel: query.serviceLevel } : {}),
        ...(query.validFrom ? { validFrom: query.validFrom } : {}),
        ...(query.validTo ? { validTo: query.validTo } : {}),
        ...(query.active === undefined ? {} : { active: query.active === "true" }),
      };
      const { items, total } = await repository.listCarrierRates(tenantId, filters);
      return { items, page: filters.page, pageSize: filters.pageSize, total };
    },
  );

  app.post(
    "/api/v1/mdm/carrier-rates",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCarrierRateInput, request.body);
      await ensureActiveCarrier(repository, tenantId, input.carrierId);
      assertValidityWindow(input.validFrom, input.validTo);
      const rate = await repository.createCarrierRate(tenantId, input);
      await recordAudit(ctx, request, "carrier_rate.create", "carrier_rate", rate.id, {
        carrierId: rate.carrierId,
        originCity: rate.originCity,
        destinationCity: rate.destinationCity,
        amount: rate.amount,
      });
      reply.code(201);
      return rate;
    },
  );

  app.patch(
    "/api/v1/mdm/carrier-rates/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateCarrierRateInput, request.body);
      const existing = await repository.getCarrierRate(tenantId, id);
      if (!existing) throw new AppError("NOT_FOUND", "carrier rate not found");
      if (input.carrierId !== undefined) {
        await ensureActiveCarrier(repository, tenantId, input.carrierId);
      }
      assertValidityWindow(
        input.validFrom !== undefined ? input.validFrom : existing.validFrom,
        input.validTo !== undefined ? input.validTo : existing.validTo,
      );
      const rate = await repository.updateCarrierRate(tenantId, id, input);
      if (!rate) throw new AppError("NOT_FOUND", "carrier rate not found");
      await recordAudit(ctx, request, "carrier_rate.update", "carrier_rate", id, {
        fields: Object.keys(input),
      });
      return rate;
    },
  );

  app.post(
    "/api/v1/mdm/carrier-rates/:id/archive",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const rate = await repository.archiveCarrierRate(tenantId, id);
      if (!rate) throw new AppError("NOT_FOUND", "carrier rate not found");
      await recordAudit(ctx, request, "carrier_rate.archive", "carrier_rate", id, { active: false });
      return { ok: true };
    },
  );
}
