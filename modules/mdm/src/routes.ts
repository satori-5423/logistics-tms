import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, formatReference, PageQuerySchema } from "@logistics/contracts";
import {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requireCustomer,
  requirePermission,
  tenantOf,
  withTransaction,
} from "@logistics/module-platform";
import { detectCustomerDuplicates } from "./duplicates.ts";
import { MdmRepository, mapCarrier, mapCustomer, mapItem, mapWarehouse } from "./repository.ts";
import {
  AddressListQuery,
  type AddressFilters,
  CarrierContractListQuery,
  type CarrierContractFilters,
  CarrierQualificationListQuery,
  type CarrierQualificationFilters,
  CarrierRateListQuery,
  type CarrierRateFilters,
  CreateAddressInput,
  CreateCarrierContractInput,
  CreateCarrierQualificationInput,
  CreateCarrierInput,
  CreateCarrierRateInput,
  CreateCustomerAddressInput,
  CreateCustomerContactInput,
  CreateCustomerInput,
  CreateDriverInput,
  CreateHolidayInput,
  CreateItemAttachmentInput,
  CreateItemInput,
  CreateItemPackageInput,
  CreateServiceAreaInput,
  CreateVehicleTypeInput,
  CreateWarehouseInput,
  UpdateAddressInput,
  UpdateCarrierInput,
  UpdateCarrierRateInput,
  UpdateCustomerContactInput,
  UpdateCustomerCreditLimitInput,
  UpdateCustomerInput,
  UpdateDriverInput,
  UpdateHolidayInput,
  UpdateItemInput,
  UpdateItemPackageInput,
  UpdateServiceAreaInput,
  UpdateVehicleTypeInput,
  UpdateWarehouseInput,
  DriverListQuery,
  type DriverFilters,
  HolidayListQuery,
  type HolidayFilters,
  ServiceAreaListQuery,
  type ServiceAreaFilters,
  VehicleTypeListQuery,
  type VehicleTypeFilters,
} from "./schemas.ts";

const IdParams = z.object({ id: z.string().uuid() });
const PackageIdParams = z.object({ packageId: z.string().uuid() });
const ContactIdParams = z.object({ contactId: z.string().uuid() });
const AreaIdParams = z.object({ areaId: z.string().uuid() });
const AttachmentIdParams = z.object({ attachmentId: z.string().uuid() });

function parseId(params: unknown): string {
  const result = IdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.id;
}

function parsePackageId(params: unknown): string {
  const result = PackageIdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.packageId;
}

function parseContactId(params: unknown): string {
  const result = ContactIdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.contactId;
}

function parseAreaId(params: unknown): string {
  const result = AreaIdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.areaId;
}

function parseAttachmentId(params: unknown): string {
  const result = AttachmentIdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.attachmentId;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

function uniqueViolationConstraint(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as { code?: string; constraint?: string };
  return candidate.code === "23505" ? candidate.constraint : undefined;
}

async function recordAudit(
  ctx: ModuleContext,
  request: FastifyRequest,
  action: string,
  entity: string,
  entityId: string,
  data: unknown,
): Promise<void> {
  const principal = principalOf(request);
  await ctx.ports.audit.record({
    tenantId: principal.tenantId,
    actorUserId: principal.userId,
    action,
    entity,
    entityId,
    data,
  });
}

function assertValidityWindow(
  validFrom: string | null | undefined,
  validTo: string | null | undefined,
): void {
  if (validFrom && validTo && validFrom > validTo) {
    throw new AppError("VALIDATION_FAILED", "validFrom must not be after validTo");
  }
}

async function ensureActiveCarrier(
  repository: MdmRepository,
  tenantId: string,
  carrierId: string,
): Promise<void> {
  const carrier = await repository.getCarrier(tenantId, carrierId);
  if (!carrier) throw new AppError("NOT_FOUND", "carrier not found");
  if (!carrier.active) throw new AppError("UNPROCESSABLE", "carrier is archived");
}

async function ensureCarrierExists(
  repository: MdmRepository,
  tenantId: string,
  carrierId: string,
): Promise<void> {
  const carrier = await repository.getCarrier(tenantId, carrierId);
  if (!carrier) throw new AppError("NOT_FOUND", "carrier not found");
}

async function ensureAddressOwner(
  repository: MdmRepository,
  tenantId: string,
  ownerType: "customer" | "warehouse",
  ownerId: string,
): Promise<void> {
  if (ownerType === "customer") {
    if (!(await repository.getCustomer(tenantId, ownerId))) {
      throw new AppError("NOT_FOUND", "customer not found");
    }
    return;
  }
  if (!(await repository.getWarehouse(tenantId, ownerId))) {
    throw new AppError("NOT_FOUND", "warehouse not found");
  }
}

async function ensureItemExists(
  repository: MdmRepository,
  tenantId: string,
  itemId: string,
): Promise<void> {
  if (!(await repository.getItem(tenantId, itemId))) {
    throw new AppError("NOT_FOUND", "item not found");
  }
}

async function ensureCustomerExists(
  repository: MdmRepository,
  tenantId: string,
  customerId: string,
): Promise<void> {
  if (!(await repository.getCustomer(tenantId, customerId))) {
    throw new AppError("NOT_FOUND", "customer not found");
  }
}

function packageConflict(error: unknown): AppError | undefined {
  const constraint = uniqueViolationConstraint(error);
  if (!constraint) return undefined;
  if (constraint.includes("one_default")) {
    return new AppError("CONFLICT", "another package is already the default");
  }
  return new AppError("CONFLICT", "package unit already exists for this item");
}

export function registerMdmRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;
  const repository = new MdmRepository(db);

  app.get(
    "/api/v1/mdm/customers",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const query = parseQuery(PageQuerySchema, request.query);
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;
      const offset = (page - 1) * pageSize;
      const like = `%${query.q ?? ""}%`;
      const { rows } = await db.query(
        `select * from mdm.customer
          where tenant_id = $1 and ($2 = '%%' or name ilike $2 or code ilike $2)
          order by created_at desc
          limit $3 offset $4`,
        [tenantId, like, pageSize, offset],
      );
      const { rows: countRows } = await db.query(
        `select count(*)::int as total from mdm.customer
          where tenant_id = $1 and ($2 = '%%' or name ilike $2 or code ilike $2)`,
        [tenantId, like],
      );
      return {
        items: rows.map(mapCustomer),
        page,
        pageSize,
        total: Number(countRows[0]?.["total"] ?? 0),
      };
    },
  );

  app.get(
    "/api/v1/mdm/customers/duplicates",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customers = await repository.listCustomersForDuplicateScan(tenantId);
      return { items: detectCustomerDuplicates(customers) };
    },
  );

  app.post(
    "/api/v1/mdm/customers",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCustomerInput, request.body);
      const id = randomUUID();
      const code =
        input.code ?? formatReference("CUS", new Date().getUTCFullYear(), await ctx.ports.reference.next(tenantId, "customer"));
      const { rows } = await db.query(
        `insert into mdm.customer (id, tenant_id, code, name, contact_name, contact_phone, email, city)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
        [
          id,
          tenantId,
          code,
          input.name,
          input.contactName ?? null,
          input.contactPhone ?? null,
          input.email ?? null,
          input.city ?? null,
        ],
      );
      reply.code(201);
      return mapCustomer(rows[0]!);
    },
  );

  app.patch(
    "/api/v1/mdm/customers/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateCustomerInput, request.body);
      let customer;
      try {
        customer = await repository.updateCustomer(tenantId, id, input);
      } catch (error) {
        if (isUniqueViolation(error)) throw new AppError("CONFLICT", "customer code already exists");
        throw error;
      }
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      await recordAudit(ctx, request, "customer.update", "customer", id, { fields: Object.keys(input) });
      return customer;
    },
  );

  app.post(
    "/api/v1/mdm/customers/:id/archive",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const customer = await repository.archiveCustomer(tenantId, id);
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      await recordAudit(ctx, request, "customer.archive", "customer", id, { active: false });
      return { ok: true };
    },
  );

  app.get(
    "/api/v1/mdm/customers/:id/credit-limit",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = parseId(request.params);
      const creditLimit = await repository.getCustomerCreditLimit(tenantId, customerId);
      if (!creditLimit) throw new AppError("NOT_FOUND", "customer not found");
      return creditLimit;
    },
  );

  app.patch(
    "/api/v1/mdm/customers/:id/credit-limit",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = parseId(request.params);
      const input = parseBody(UpdateCustomerCreditLimitInput, request.body);
      const creditLimit = await repository.updateCustomerCreditLimit(tenantId, customerId, input);
      if (!creditLimit) throw new AppError("NOT_FOUND", "customer not found");
      await recordAudit(ctx, request, "customer.credit_limit.update", "customer", customerId, {
        creditLimit: creditLimit.creditLimit,
        currency: creditLimit.currency,
      });
      return creditLimit;
    },
  );

  app.get(
    "/api/v1/mdm/customers/:id/contacts",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = parseId(request.params);
      const customer = await repository.getCustomer(tenantId, customerId);
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      let items = await repository.listCustomerContacts(tenantId, customerId);
      const name = customer.contactName?.trim() ?? "";
      const phone = customer.contactPhone?.trim() ?? "";
      if (!items.some((contact) => contact.isPrimary) && (name.length > 0 || phone.length > 0)) {
        try {
          await withTransaction(ctx.db, async (client) => {
            const txRepository = new MdmRepository(client);
            return txRepository.createCustomerContact(tenantId, customerId, {
              name: name.length > 0 ? name : "Primary contact",
              phone: phone.length > 0 ? phone : null,
              isPrimary: true,
            });
          });
          items = await repository.listCustomerContacts(tenantId, customerId);
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          items = await repository.listCustomerContacts(tenantId, customerId);
        }
      }
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/customers/:id/contacts",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const customerId = parseId(request.params);
      const input = parseBody(CreateCustomerContactInput, request.body);
      await ensureCustomerExists(repository, tenantId, customerId);
      let contact;
      try {
        contact = await withTransaction(ctx.db, async (client) => {
          const txRepository = new MdmRepository(client);
          return txRepository.createCustomerContact(tenantId, customerId, input);
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "another primary contact already exists");
        }
        throw error;
      }
      await recordAudit(ctx, request, "customer_contact.create", "customer_contact", contact.id, {
        customerId,
        name: contact.name,
        isPrimary: contact.isPrimary,
      });
      reply.code(201);
      return contact;
    },
  );

  app.patch(
    "/api/v1/mdm/customers/:id/contacts/:contactId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = parseId(request.params);
      const contactId = parseContactId(request.params);
      const input = parseBody(UpdateCustomerContactInput, request.body);
      await ensureCustomerExists(repository, tenantId, customerId);
      let contact;
      try {
        contact = await withTransaction(ctx.db, async (client) => {
          const txRepository = new MdmRepository(client);
          return txRepository.updateCustomerContact(tenantId, customerId, contactId, input);
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "another primary contact already exists");
        }
        throw error;
      }
      if (!contact) throw new AppError("NOT_FOUND", "customer contact not found");
      await recordAudit(ctx, request, "customer_contact.update", "customer_contact", contactId, {
        customerId,
        fields: Object.keys(input),
      });
      return contact;
    },
  );

  app.delete(
    "/api/v1/mdm/customers/:id/contacts/:contactId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const customerId = parseId(request.params);
      const contactId = parseContactId(request.params);
      await ensureCustomerExists(repository, tenantId, customerId);
      const deleted = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        return txRepository.deleteCustomerContact(tenantId, customerId, contactId);
      });
      if (!deleted) throw new AppError("NOT_FOUND", "customer contact not found");
      await recordAudit(ctx, request, "customer_contact.delete", "customer_contact", contactId, {
        customerId,
      });
      return { ok: true };
    },
  );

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

  app.get(
    "/api/v1/customer/catalog",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      if (!principal.roles.includes("customer")) {
        throw new AppError("FORBIDDEN", "customer role required");
      }
      const tenantId = tenantOf(request);
      requireCustomer(request);
      const [warehouses, items] = await Promise.all([
        repository.listCustomerCatalogWarehouses(tenantId),
        repository.listCustomerCatalogItems(tenantId),
      ]);
      return { warehouses, items };
    },
  );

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

  app.get(
    "/api/v1/mdm/items/:id/packages",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      await ensureItemExists(repository, tenantId, itemId);
      const items = await repository.listItemPackages(tenantId, itemId);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/items/:id/packages",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const input = parseBody(CreateItemPackageInput, request.body);
      await ensureItemExists(repository, tenantId, itemId);
      let itemPackage;
      try {
        itemPackage = await repository.createItemPackage(tenantId, itemId, input);
      } catch (error) {
        const conflict = packageConflict(error);
        if (conflict) throw conflict;
        throw error;
      }
      await recordAudit(ctx, request, "item_package.create", "item_package", itemPackage.id, {
        itemId,
        unit: itemPackage.unit,
        factor: itemPackage.factor,
        isDefault: itemPackage.isDefault,
      });
      reply.code(201);
      return itemPackage;
    },
  );

  app.patch(
    "/api/v1/mdm/items/:id/packages/:packageId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const packageId = parsePackageId(request.params);
      const input = parseBody(UpdateItemPackageInput, request.body);
      await ensureItemExists(repository, tenantId, itemId);
      let itemPackage;
      try {
        itemPackage = await repository.updateItemPackage(tenantId, itemId, packageId, input);
      } catch (error) {
        const conflict = packageConflict(error);
        if (conflict) throw conflict;
        throw error;
      }
      if (!itemPackage) throw new AppError("NOT_FOUND", "item package not found");
      await recordAudit(ctx, request, "item_package.update", "item_package", packageId, {
        itemId,
        fields: Object.keys(input),
      });
      return itemPackage;
    },
  );

  app.delete(
    "/api/v1/mdm/items/:id/packages/:packageId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const packageId = parsePackageId(request.params);
      await ensureItemExists(repository, tenantId, itemId);
      const deleted = await repository.deleteItemPackage(tenantId, itemId, packageId);
      if (!deleted) throw new AppError("NOT_FOUND", "item package not found");
      await recordAudit(ctx, request, "item_package.delete", "item_package", packageId, {
        itemId,
      });
      return { ok: true };
    },
  );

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

  app.get(
    "/api/v1/mdm/items/:id/attachments",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      await ensureItemExists(repository, tenantId, itemId);
      const items = await repository.listItemAttachments(tenantId, itemId);
      return { items };
    },
  );

  app.post(
    "/api/v1/mdm/items/:id/attachments",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const input = parseBody(CreateItemAttachmentInput, request.body);
      await ensureItemExists(repository, tenantId, itemId);
      const file = await ctx.ports.files.get(tenantId, input.fileId);
      if (!file) throw new AppError("NOT_FOUND", "file not found");
      let attachment;
      try {
        attachment = await repository.createItemAttachment(tenantId, itemId, input);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "file is already attached to this item");
        }
        throw error;
      }
      await recordAudit(ctx, request, "item_attachment.create", "item_attachment", attachment.id, {
        itemId,
        fileId: attachment.fileId,
        kind: attachment.kind,
      });
      reply.code(201);
      return attachment;
    },
  );

  app.delete(
    "/api/v1/mdm/items/:id/attachments/:attachmentId",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const itemId = parseId(request.params);
      const attachmentId = parseAttachmentId(request.params);
      await ensureItemExists(repository, tenantId, itemId);
      const deleted = await repository.deleteItemAttachment(tenantId, itemId, attachmentId);
      if (!deleted) throw new AppError("NOT_FOUND", "item attachment not found");
      await recordAudit(ctx, request, "item_attachment.delete", "item_attachment", attachmentId, {
        itemId,
      });
      return { ok: true };
    },
  );

  app.get("/api/v1/mdm/items", { preHandler: [requirePermission("mdm:read")] }, async (request) => {
    const tenantId = tenantOf(request);
    const query = parseQuery(PageQuerySchema, request.query);
    const like = `%${query.q ?? ""}%`;
    const { rows } = await db.query(
      `select * from mdm.item
        where tenant_id = $1 and ($2 = '%%' or name ilike $2 or sku ilike $2)
        order by created_at desc limit $3 offset $4`,
      [tenantId, like, query.pageSize ?? 20, ((query.page ?? 1) - 1) * (query.pageSize ?? 20)],
    );
    const { rows: countRows } = await db.query(
      `select count(*)::int as total from mdm.item
        where tenant_id = $1 and ($2 = '%%' or name ilike $2 or sku ilike $2)`,
      [tenantId, like],
    );
    return {
      items: rows.map(mapItem),
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 20,
      total: Number(countRows[0]?.["total"] ?? 0),
    };
  });

  app.post("/api/v1/mdm/items", { preHandler: [requirePermission("mdm:write")] }, async (request, reply) => {
    const tenantId = tenantOf(request);
    const input = parseBody(CreateItemInput, request.body);
    try {
      const { rows } = await db.query(
        `insert into mdm.item (id, tenant_id, sku, name, unit, weight_kg, volume_m3, batch_tracked, expiry_tracked)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
        [
          randomUUID(),
          tenantId,
          input.sku,
          input.name,
          input.unit ?? "PCS",
          input.weightKg ?? 0,
          input.volumeM3 ?? 0,
          input.batchTracked ?? false,
          input.expiryTracked ?? false,
        ],
      );
      reply.code(201);
      return mapItem(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("CONFLICT", "sku already exists");
      throw error;
    }
  });

  app.patch("/api/v1/mdm/items/:id", { preHandler: [requirePermission("mdm:write")] }, async (request) => {
    const tenantId = tenantOf(request);
    const id = parseId(request.params);
    const input = parseBody(UpdateItemInput, request.body);
    let item;
    try {
      item = await repository.updateItem(tenantId, id, input);
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("CONFLICT", "sku already exists");
      throw error;
    }
    if (!item) throw new AppError("NOT_FOUND", "item not found");
    await recordAudit(ctx, request, "item.update", "item", id, { fields: Object.keys(input) });
    return item;
  });

  app.post("/api/v1/mdm/items/:id/archive", { preHandler: [requirePermission("mdm:write")] }, async (request) => {
    const tenantId = tenantOf(request);
    const id = parseId(request.params);
    const item = await repository.archiveItem(tenantId, id);
    if (!item) throw new AppError("NOT_FOUND", "item not found");
    await recordAudit(ctx, request, "item.archive", "item", id, { active: false });
    return { ok: true };
  });
}
