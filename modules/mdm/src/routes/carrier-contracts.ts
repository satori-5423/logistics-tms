import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { MdmRepository } from "../repository.ts";
import {
  CarrierContractListQuery, CarrierQualificationListQuery, CreateCarrierContractInput,
  CreateCarrierQualificationInput, type CarrierContractFilters, type CarrierQualificationFilters,
} from "../schemas.ts";
import {
  parseId, isUniqueViolation, recordAudit, assertValidityWindow, ensureCarrierExists,
} from "./shared.ts";

export function registerCarrierContractRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.get(
    "/api/v1/mdm/carrier-contracts",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(CarrierContractListQuery, request.query);
      const filters: CarrierContractFilters = {
        ...(query.carrierId ? { carrierId: query.carrierId } : {}),
        ...(query.active === undefined ? {} : { active: query.active === "true" }),
      };
      const items = await repository.listCarrierContracts(tenantId, filters);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/carrier-contracts",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCarrierContractInput, request.body);
      await ensureCarrierExists(repository, tenantId, input.carrierId);
      assertValidityWindow(input.validFrom, input.validTo);
      let contract;
      try {
        contract = await repository.createCarrierContract(tenantId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "contract number already exists");
        }
        throw error;
      }
      await recordAudit(ctx, request, "carrier_contract.create", "carrier_contract", contract.id, {
        carrierId: contract.carrierId,
        contractNo: contract.contractNo,
        validFrom: contract.validFrom,
        validTo: contract.validTo,
      });
      reply.code(201);
      return contract;
    },
  );

  app.patch(
    "/api/v1/mdm/carrier-contracts/:id/archive",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const contract = await repository.archiveCarrierContract(tenantId, id);
      if (!contract) throw new AppError("NOT_FOUND", "carrier contract not found");
      await recordAudit(ctx, request, "carrier_contract.archive", "carrier_contract", id, {
        archivedAt: contract.archivedAt,
      });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/mdm/carrier-qualifications",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(CarrierQualificationListQuery, request.query);
      const filters: CarrierQualificationFilters = {
        ...(query.carrierId ? { carrierId: query.carrierId } : {}),
        ...(query.active === undefined ? {} : { active: query.active === "true" }),
      };
      const items = await repository.listCarrierQualifications(tenantId, filters);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/carrier-qualifications",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCarrierQualificationInput, request.body);
      await ensureCarrierExists(repository, tenantId, input.carrierId);
      assertValidityWindow(input.validFrom, input.validTo);
      let qualification;
      try {
        qualification = await repository.createCarrierQualification(tenantId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "carrier qualification already exists");
        }
        throw error;
      }
      await recordAudit(
        ctx,
        request,
        "carrier_qualification.create",
        "carrier_qualification",
        qualification.id,
        {
          carrierId: qualification.carrierId,
          type: qualification.type,
          referenceNo: qualification.referenceNo,
          validFrom: qualification.validFrom,
          validTo: qualification.validTo,
        },
      );
      reply.code(201);
      return qualification;
    },
  );

  app.patch(
    "/api/v1/mdm/carrier-qualifications/:id/archive",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const qualification = await repository.archiveCarrierQualification(tenantId, id);
      if (!qualification) throw new AppError("NOT_FOUND", "carrier qualification not found");
      await recordAudit(
        ctx,
        request,
        "carrier_qualification.archive",
        "carrier_qualification",
        id,
        { archivedAt: qualification.archivedAt },
      );
      return { ok: true };
    },
  );
}
