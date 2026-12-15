import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  parseBody, parseQuery, principalOf, requirePermission, tenantOf, withTransaction,
} from "@logistics/module-platform";
import { MdmRepository } from "../repository.ts";
import {
  ChangeRequestListQuery, CreateChangeRequestInput, RejectChangeRequestInput,
} from "../schemas.ts";
import { parseId, isUniqueViolation, recordAudit, businessDateOf } from "./shared.ts";

async function ensureEntityExists(
  repository: MdmRepository,
  tenantId: string,
  entityType: CreateChangeRequestInput["entityType"],
  entityId: string,
): Promise<void> {
  if (entityType === "customer") {
    if (!(await repository.getCustomer(tenantId, entityId))) {
      throw new AppError("NOT_FOUND", "customer not found");
    }
    return;
  }
  if (entityType === "item") {
    if (!(await repository.getItem(tenantId, entityId))) {
      throw new AppError("NOT_FOUND", "item not found");
    }
    return;
  }
  if (!(await repository.getCarrier(tenantId, entityId))) {
    throw new AppError("NOT_FOUND", "carrier not found");
  }
}

export function registerChangeRequestRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.post(
    "/api/v1/mdm/change-requests",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const input = parseBody(CreateChangeRequestInput, request.body);
      await ensureEntityExists(repository, tenantId, input.entityType, input.entityId);
      const changeRequest = await repository.createChangeRequest(tenantId, input, principal.userId);
      await recordAudit(ctx, request, "change_request.create", "change_request", changeRequest.id, {
        entityType: changeRequest.entityType,
        entityId: changeRequest.entityId,
        fields: Object.keys(input.changes),
      });
      reply.code(201);
      return changeRequest;
    },
  );

  app.get(
    "/api/v1/mdm/change-requests",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(ChangeRequestListQuery, request.query);
      const items = await repository.listChangeRequests(tenantId, query.status);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/change-requests/:id/approve",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const id = parseId(request.params);
      const effectiveDate = businessDateOf(ctx.clock);
      const result = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        const changeRequest = await txRepository.getChangeRequestForUpdate(tenantId, id);
        if (!changeRequest) throw new AppError("NOT_FOUND", "change request not found");
        if (changeRequest.status !== "PENDING") {
          throw new AppError("CONFLICT", "change request is not pending");
        }
        const parsed = CreateChangeRequestInput.safeParse({
          entityType: changeRequest.entityType,
          entityId: changeRequest.entityId,
          changes: changeRequest.changes,
        });
        if (!parsed.success) {
          throw new AppError("VALIDATION_FAILED", "change request changes are invalid", parsed.error.issues);
        }
        const data = parsed.data;
        await ensureEntityExists(txRepository, tenantId, data.entityType, data.entityId);
        let updated;
        try {
          if (data.entityType === "customer") {
            updated = await txRepository.updateCustomer(tenantId, data.entityId, data.changes, effectiveDate);
          } else if (data.entityType === "item") {
            updated = await txRepository.updateItem(
              tenantId,
              data.entityId,
              data.changes,
              effectiveDate,
            );
          } else {
            updated = await txRepository.updateCarrier(tenantId, data.entityId, data.changes);
          }
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new AppError("CONFLICT", `${data.entityType} update conflicts with existing data`);
          }
          throw error;
        }
        if (!updated) throw new AppError("NOT_FOUND", `${data.entityType} not found`);
        const approved = await txRepository.approveChangeRequest(tenantId, id, principal.userId);
        if (!approved) throw new AppError("CONFLICT", "change request is not pending");
        return {
          changeRequest: approved,
          entityType: data.entityType,
          entityId: data.entityId,
          fields: Object.keys(data.changes),
        };
      });
      await recordAudit(ctx, request, `${result.entityType}.update`, result.entityType, result.entityId, {
        fields: result.fields,
        changeRequestId: id,
      });
      await recordAudit(ctx, request, "change_request.approve", "change_request", id, {
        entityType: result.entityType,
        entityId: result.entityId,
        fields: result.fields,
      });
      return result.changeRequest;
    },
  );

  app.post(
    "/api/v1/mdm/change-requests/:id/reject",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const id = parseId(request.params);
      const input = parseBody(RejectChangeRequestInput, request.body ?? {});
      const rejected = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        const changeRequest = await txRepository.getChangeRequestForUpdate(tenantId, id);
        if (!changeRequest) throw new AppError("NOT_FOUND", "change request not found");
        if (changeRequest.status !== "PENDING") {
          throw new AppError("CONFLICT", "change request is not pending");
        }
        const result = await txRepository.rejectChangeRequest(tenantId, id, principal.userId, input.note ?? null);
        if (!result) throw new AppError("CONFLICT", "change request is not pending");
        return result;
      });
      await recordAudit(ctx, request, "change_request.reject", "change_request", id, {
        entityType: rejected.entityType,
        entityId: rejected.entityId,
        note: input.note ?? null,
      });
      return rejected;
    },
  );
}
