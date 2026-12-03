import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  parseBody, parseQuery, requireAuth, requireCustomer, requirePermission, tenantOf,
} from "@logistics/module-platform";
import { MdmRepository } from "../repository.ts";
import {
  AddressListQuery, CreateAddressInput, CreateCustomerAddressInput, UpdateAddressInput,
  type AddressFilters,
} from "../schemas.ts";
import { parseId, isUniqueViolation, recordAudit, ensureAddressOwner } from "./shared.ts";

export function registerAddressRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.get(
    "/api/v1/mdm/addresses",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(AddressListQuery, request.query);
      const filters: AddressFilters = {
        ...(query.ownerType ? { ownerType: query.ownerType } : {}),
        ...(query.ownerId ? { ownerId: query.ownerId } : {}),
      };
      const items = await repository.listAddresses(tenantId, filters);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/addresses",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateAddressInput, request.body);
      await ensureAddressOwner(repository, tenantId, input.ownerType, input.ownerId);
      let address;
      try {
        address = await repository.createAddress(tenantId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "address label already exists for this owner");
        }
        throw error;
      }
      await recordAudit(ctx, request, "address.create", "address", address.id, {
        ownerType: address.ownerType,
        ownerId: address.ownerId,
        label: address.label,
      });
      reply.code(201);
      return address;
    },
  );

  app.patch(
    "/api/v1/mdm/addresses/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateAddressInput, request.body);
      let address;
      try {
        address = await repository.updateAddress(tenantId, id, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "address label already exists for this owner");
        }
        throw error;
      }
      if (!address) throw new AppError("NOT_FOUND", "address not found");
      await recordAudit(ctx, request, "address.update", "address", id, {
        fields: Object.keys(input),
      });
      return address;
    },
  );

  app.delete(
    "/api/v1/mdm/addresses/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const deleted = await repository.deleteAddress(tenantId, id);
      if (!deleted) throw new AppError("NOT_FOUND", "address not found");
      await recordAudit(ctx, request, "address.delete", "address", id, {});
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/customer/addresses",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const items = await repository.listAddresses(tenantId, {
        ownerType: "customer",
        ownerId: customerId,
      });
      return { items };
    },
  );

  app.post(
    "/api/v1/customer/addresses",
    { preHandler: [requireAuth()] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const input = parseBody(CreateCustomerAddressInput, request.body);
      let address;
      try {
        address = await repository.createAddress(tenantId, {
          ...input,
          ownerType: "customer",
          ownerId: customerId,
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "address label already exists for this owner");
        }
        throw error;
      }
      await recordAudit(ctx, request, "address.create", "address", address.id, {
        ownerType: address.ownerType,
        ownerId: address.ownerId,
        label: address.label,
      });
      reply.code(201);
      return address;
    },
  );

  app.patch(
    "/api/v1/customer/addresses/:id",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateAddressInput, request.body);
      const existing = await repository.getAddress(tenantId, id);
      if (!existing || existing.ownerType !== "customer" || existing.ownerId !== customerId) {
        throw new AppError("NOT_FOUND", "address not found");
      }
      let address;
      try {
        address = await repository.updateAddress(tenantId, id, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "address label already exists for this owner");
        }
        throw error;
      }
      if (!address) throw new AppError("NOT_FOUND", "address not found");
      await recordAudit(ctx, request, "address.update", "address", id, {
        ownerType: "customer",
        ownerId: customerId,
        fields: Object.keys(input),
      });
      return address;
    },
  );

  app.delete(
    "/api/v1/customer/addresses/:id",
    { preHandler: [requireAuth()] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = requireCustomer(request);
      const id = parseId(request.params);
      const existing = await repository.getAddress(tenantId, id);
      if (!existing || existing.ownerType !== "customer" || existing.ownerId !== customerId) {
        throw new AppError("NOT_FOUND", "address not found");
      }
      const deleted = await repository.deleteAddress(tenantId, id);
      if (!deleted) throw new AppError("NOT_FOUND", "address not found");
      await recordAudit(ctx, request, "address.delete", "address", id, {
        ownerType: "customer",
        ownerId: customerId,
      });
      return { ok: true };
    },
  );
}
