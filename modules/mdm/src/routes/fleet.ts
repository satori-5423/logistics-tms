import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { MdmRepository } from "../repository.ts";
import {
  CreateDriverInput, CreateVehicleTypeInput, UpdateDriverInput, UpdateVehicleTypeInput,
  DriverListQuery, VehicleTypeListQuery, type DriverFilters, type VehicleTypeFilters,
} from "../schemas.ts";
import { parseId, isUniqueViolation, recordAudit } from "./shared.ts";

export function registerFleetRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.get(
    "/api/v1/mdm/vehicle-types",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(VehicleTypeListQuery, request.query);
      const filters: VehicleTypeFilters = {
        ...(query.active === undefined ? {} : { active: query.active === "true" }),
      };
      const items = await repository.listVehicleTypes(tenantId, filters);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/vehicle-types",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateVehicleTypeInput, request.body);
      let vehicleType;
      try {
        vehicleType = await repository.createVehicleType(tenantId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "vehicle type code already exists");
        }
        throw error;
      }
      await recordAudit(ctx, request, "vehicle_type.create", "vehicle_type", vehicleType.id, {
        code: vehicleType.code,
        name: vehicleType.name,
        maxWeightKg: vehicleType.maxWeightKg,
        maxVolumeM3: vehicleType.maxVolumeM3,
      });
      reply.code(201);
      return vehicleType;
    },
  );

  app.patch(
    "/api/v1/mdm/vehicle-types/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateVehicleTypeInput, request.body);
      let vehicleType;
      try {
        vehicleType = await repository.updateVehicleType(tenantId, id, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "vehicle type code already exists");
        }
        throw error;
      }
      if (!vehicleType) throw new AppError("NOT_FOUND", "vehicle type not found");
      await recordAudit(ctx, request, "vehicle_type.update", "vehicle_type", id, {
        fields: Object.keys(input),
      });
      return vehicleType;
    },
  );

  app.patch(
    "/api/v1/mdm/vehicle-types/:id/archive",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const vehicleType = await repository.archiveVehicleType(tenantId, id);
      if (!vehicleType) throw new AppError("NOT_FOUND", "vehicle type not found");
      await recordAudit(ctx, request, "vehicle_type.archive", "vehicle_type", id, {
        active: false,
      });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/mdm/drivers",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(DriverListQuery, request.query);
      const filters: DriverFilters = {
        ...(query.active === undefined ? {} : { active: query.active === "true" }),
        ...(query.expiringBefore ? { expiringBefore: query.expiringBefore } : {}),
      };
      const items = await repository.listDrivers(tenantId, filters);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/drivers",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateDriverInput, request.body);
      let driver;
      try {
        driver = await repository.createDriver(tenantId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "driver code already exists");
        }
        throw error;
      }
      await recordAudit(ctx, request, "driver.create", "driver", driver.id, {
        code: driver.code,
        licenseNo: driver.licenseNo,
        licenseExpiresOn: driver.licenseExpiresOn,
      });
      reply.code(201);
      return driver;
    },
  );

  app.patch(
    "/api/v1/mdm/drivers/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateDriverInput, request.body);
      let driver;
      try {
        driver = await repository.updateDriver(tenantId, id, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "driver code already exists");
        }
        throw error;
      }
      if (!driver) throw new AppError("NOT_FOUND", "driver not found");
      await recordAudit(ctx, request, "driver.update", "driver", id, {
        fields: Object.keys(input),
      });
      return driver;
    },
  );

  app.patch(
    "/api/v1/mdm/drivers/:id/archive",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const driver = await repository.archiveDriver(tenantId, id);
      if (!driver) throw new AppError("NOT_FOUND", "driver not found");
      await recordAudit(ctx, request, "driver.archive", "driver", id, { active: false });
      return { ok: true };
    },
  );
}
