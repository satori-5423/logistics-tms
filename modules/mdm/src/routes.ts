import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError, formatReference, PageQuerySchema } from "@logistics/contracts";
import { parseBody, parseQuery, requirePermission, tenantOf } from "@logistics/module-platform";
import { mapCarrier, mapCustomer, mapItem, mapWarehouse } from "./repository.ts";

const CreateCustomerInput = z.object({
  code: z.string().max(32).optional(),
  name: z.string().min(1).max(200),
  contactName: z.string().max(120).optional(),
  contactPhone: z.string().max(60).optional(),
  email: z.string().email().max(200).optional(),
  city: z.string().max(120).optional(),
});

const CreateWarehouseInput = z.object({
  code: z.string().max(32).optional(),
  name: z.string().min(1).max(200),
  city: z.string().min(1).max(120),
  address: z.string().max(400).optional(),
});

const CreateCarrierInput = z.object({
  code: z.string().max(32).optional(),
  name: z.string().min(1).max(200),
  serviceLevel: z.string().max(40).optional(),
});

const CreateItemInput = z.object({
  sku: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  unit: z.string().max(20).optional(),
  weightKg: z.number().nonnegative().optional(),
  volumeM3: z.number().nonnegative().optional(),
  batchTracked: z.boolean().optional(),
  expiryTracked: z.boolean().optional(),
});

export function registerMdmRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  const db = ctx.db;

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
      if (typeof error === "object" && error !== null && (error as { code?: string }).code === "23505") {
        throw new AppError("CONFLICT", "sku already exists");
      }
      throw error;
    }
  });
}
