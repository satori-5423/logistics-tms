import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, formatReference, PageQuerySchema } from "@logistics/contracts";
import {
  parseBody, parseQuery, principalOf, requireAuth, requireCustomer, requirePermission, tenantOf,
  withTransaction,
} from "@logistics/module-platform";
import { detectCustomerDuplicates } from "../duplicates.ts";
import { MdmRepository, mapCustomer } from "../repository.ts";
import {
  CreateCustomerContactInput, CreateCustomerInput, CustomerAsOfQuery, MergeCustomerInput,
  UpdateCustomerContactInput, UpdateCustomerCreditLimitInput, UpdateCustomerInput,
} from "../schemas.ts";
import {
  parseId, lookupId, parseContactId, isUniqueViolation, recordAudit, ensureCustomerExists,
  businessDateOf,
} from "./shared.ts";

export function registerCustomerRoutes(app: FastifyInstance, ctx: ModuleContext): void {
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
    "/api/v1/mdm/customers/:id/merge",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const sourceId = lookupId(request.params);
      if (!sourceId) throw new AppError("NOT_FOUND", "customer not found");

      let input: MergeCustomerInput;
      try {
        input = parseBody(MergeCustomerInput, request.body);
      } catch (error) {
        const body = request.body;
        const rawTarget =
          body !== null && typeof body === "object" && !Array.isArray(body)
            ? (body as Record<string, unknown>)["targetCustomerId"]
            : undefined;
        const onlyTarget =
          body !== null &&
          typeof body === "object" &&
          !Array.isArray(body) &&
          Object.keys(body).length === 1 &&
          Object.keys(body)[0] === "targetCustomerId" &&
          typeof rawTarget === "string";
        if (onlyTarget && error instanceof AppError && error.code === "VALIDATION_FAILED") {
          throw new AppError("NOT_FOUND", "target customer not found");
        }
        throw error;
      }

      const targetId = input.targetCustomerId;
      if (sourceId === targetId) {
        throw new AppError("VALIDATION_FAILED", "source and target customers must differ");
      }
      const [source, target] = await Promise.all([
        repository.getCustomer(tenantId, sourceId),
        repository.getCustomer(tenantId, targetId),
      ]);
      if (!source) throw new AppError("NOT_FOUND", "customer not found");
      if (!target) throw new AppError("NOT_FOUND", "target customer not found");

      const internalReferences = await repository.getCustomerInternalReferences(tenantId, sourceId);
      if (internalReferences.length > 0) {
        throw new AppError("CONFLICT", "customer has references and cannot be merged", {
          references: internalReferences,
        });
      }

      const referenceChecks: Array<{
        name: string;
        port:
          | {
              hasCustomerReferences?: (
                tenantId: string,
                customerId: string,
              ) => Promise<boolean>;
            }
          | undefined;
      }> = [
        { name: "orders", port: ctx.ports.orders },
        { name: "billing", port: ctx.ports.billing },
        { name: "stock", port: ctx.ports.stock },
        { name: "transport", port: ctx.ports.transport },
        { name: "tracking", port: ctx.ports.tracking },
        { name: "platform", port: ctx.ports.platform },
      ];
      const missingModules = referenceChecks
        .filter(({ port }) => typeof port?.hasCustomerReferences !== "function")
        .map(({ name }) => name);
      if (missingModules.length > 0) {
        throw new AppError("UNPROCESSABLE", "customer reference check unavailable", {
          modules: missingModules,
        });
      }

      let externalResults: Array<string | null>;
      try {
        externalResults = await Promise.all(
          referenceChecks.map(async ({ name, port }) =>
            (await port!.hasCustomerReferences!(tenantId, sourceId)) ? name : null,
          ),
        );
      } catch {
        throw new AppError("UNPROCESSABLE", "customer reference check unavailable");
      }
      const externalReferences = externalResults
        .filter((name): name is string => name !== null)
        .sort();
      if (externalReferences.length > 0) {
        throw new AppError("CONFLICT", "customer has references and cannot be merged", {
          references: externalReferences,
        });
      }

      const mergedTarget = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        const deleted = await txRepository.deleteCustomer(tenantId, sourceId);
        if (!deleted) throw new AppError("NOT_FOUND", "customer not found");
        return txRepository.getCustomer(tenantId, targetId);
      });
      if (!mergedTarget) throw new AppError("NOT_FOUND", "target customer not found");
      await recordAudit(ctx, request, "customer.merge", "customer", sourceId, {
        targetCustomerId: targetId,
      });
      return mergedTarget;
    },
  );

  app.get(
    "/api/v1/mdm/customers/:id",
    { preHandler: [requirePermission("mdm:read")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const query = parseQuery(CustomerAsOfQuery, request.query);
      const customer = query.asOf
        ? await repository.getCustomerAsOf(tenantId, id, query.asOf)
        : await repository.getCustomer(tenantId, id);
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      return customer;
    },
  );

  app.post(
    "/api/v1/mdm/customers",
    { preHandler: [requirePermission("mdm:write")] },
    async (request, reply) => {
      const tenantId = tenantOf(request);
      const input = parseBody(CreateCustomerInput, request.body);
      const code =
        input.code ?? formatReference("CUS", new Date().getUTCFullYear(), await ctx.ports.reference.next(tenantId, "customer"));
      const effectiveDate = businessDateOf(ctx.clock);
      const customer = await withTransaction(ctx.db, async (client) => {
        const txRepository = new MdmRepository(client);
        return txRepository.createCustomer(tenantId, input, code, effectiveDate);
      });
      reply.code(201);
      return customer;
    },
  );

  app.patch(
    "/api/v1/mdm/customers/:id",
    { preHandler: [requirePermission("mdm:write")] },
    async (request) => {
      const tenantId = tenantOf(request);
      const id = parseId(request.params);
      const input = parseBody(UpdateCustomerInput, request.body);
      const effectiveDate = businessDateOf(ctx.clock);
      let customer;
      try {
        customer = await withTransaction(ctx.db, async (client) => {
          const txRepository = new MdmRepository(client);
          return txRepository.updateCustomer(tenantId, id, input, effectiveDate);
        });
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
}
