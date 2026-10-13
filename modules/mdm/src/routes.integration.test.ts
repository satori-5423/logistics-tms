import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuditPort, ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerMdmRoutes } from "./routes.ts";

type AuditRecord = Parameters<AuditPort["record"]>[0];

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("mdm update and archive routes", () => {
  const tenantId = randomUUID();
  const actorId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
  const principal: Principal = {
    userId: actorId,
    tenantId,
    username: "mdm-test",
    roles: ["admin"],
    permissions: ["mdm:read", "mdm:write"],
  };

  let pool: Pool;
  let app: FastifyInstance;
  let auditRecords: AuditRecord[];

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  beforeEach(async () => {
    auditRecords = [];
    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = principal;
    });
    app.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { statusCode?: number };
      if (error instanceof AppError) {
        reply.status(error.status).send({
          error: { code: error.code, message: error.message, details: error.details },
        });
        return;
      }
      const status = error.statusCode ?? 500;
      reply.status(status).send({
        error: {
          code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL",
          message: error.message,
        },
      });
    });
    const ctx = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: false,
      },
      ports: {
        audit: {
          record: async (input: AuditRecord) => {
            auditRecords.push(input);
          },
        },
      },
    } as unknown as ModuleContext;
    registerMdmRoutes(app, ctx);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    for (const table of ["customer", "warehouse", "carrier", "item"]) {
      await pool.query(`delete from mdm.${table} where tenant_id = $1`, [tenantId]);
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  async function seedCustomer(overrides: { code?: string; name?: string } = {}): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.customer (id, tenant_id, code, name, contact_name, city)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, tenantId, overrides.code ?? `CUS-${id.slice(0, 8)}`, overrides.name ?? "Customer", null, "Shanghai"],
    );
    return id;
  }

  async function seedWarehouse(): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.warehouse (id, tenant_id, code, name, city, address)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, tenantId, `WH-${id.slice(0, 8)}`, "Main", "Shanghai", "1 Road"],
    );
    return id;
  }

  async function seedCarrier(): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.carrier (id, tenant_id, code, name, service_level)
       values ($1, $2, $3, $4, $5)`,
      [id, tenantId, `CAR-${id.slice(0, 8)}`, "Fast", "STANDARD"],
    );
    return id;
  }

  async function seedItem(): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.item (id, tenant_id, sku, name, unit, weight_kg, volume_m3)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, tenantId, `SKU-${id.slice(0, 8)}`, "Box", "PCS", 1, 0.1],
    );
    return id;
  }

  it("updates a customer and records an audit entry", async () => {
    const id = await seedCustomer({ name: "Old name" });
    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: { name: "New name", contactName: null },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id, name: "New name", contactName: null });
    expect(auditRecords).toHaveLength(1);
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "customer.update",
      entity: "customer",
      entityId: id,
    });
  });

  it("updates warehouses, carriers and items", async () => {
    const warehouseId = await seedWarehouse();
    const carrierId = await seedCarrier();
    const itemId = await seedItem();

    const warehouse = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/warehouses/${warehouseId}`,
      payload: { name: "Renamed", address: null },
    });
    const carrier = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carriers/${carrierId}`,
      payload: { serviceLevel: "EXPRESS" },
    });
    const item = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { name: "Big box", weightKg: 2.5, volumeM3: 0.5, batchTracked: true },
    });

    expect(warehouse.statusCode).toBe(200);
    expect(warehouse.json()).toMatchObject({ id: warehouseId, name: "Renamed", address: null });
    expect(carrier.statusCode).toBe(200);
    expect(carrier.json()).toMatchObject({ id: carrierId, serviceLevel: "EXPRESS" });
    expect(item.statusCode).toBe(200);
    expect(item.json()).toMatchObject({
      id: itemId,
      name: "Big box",
      weightKg: 2.5,
      volumeM3: 0.5,
      batchTracked: true,
    });
    expect(auditRecords.map((record) => record.action)).toEqual([
      "warehouse.update",
      "carrier.update",
      "item.update",
    ]);
  });

  it("archives every entity without deleting the row", async () => {
    const customerId = await seedCustomer();
    const warehouseId = await seedWarehouse();
    const carrierId = await seedCarrier();
    const itemId = await seedItem();

    for (const [entity, id] of [
      ["customers", customerId],
      ["warehouses", warehouseId],
      ["carriers", carrierId],
      ["items", itemId],
    ] as const) {
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/mdm/${entity}/${id}/archive`,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ ok: true });
    }

    const customer = await pool.query(`select active from mdm.customer where id = $1`, [customerId]);
    const warehouse = await pool.query(`select active from mdm.warehouse where id = $1`, [warehouseId]);
    const carrier = await pool.query(`select active from mdm.carrier where id = $1`, [carrierId]);
    const item = await pool.query(`select active from mdm.item where id = $1`, [itemId]);
    expect(customer.rows[0]["active"]).toBe(false);
    expect(warehouse.rows[0]["active"]).toBe(false);
    expect(carrier.rows[0]["active"]).toBe(false);
    expect(item.rows[0]["active"]).toBe(false);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "customer.archive",
      "warehouse.archive",
      "carrier.archive",
      "item.archive",
    ]);
  });

  it("returns 404 for unknown ids", async () => {
    const unknown = randomUUID();
    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${unknown}`,
      payload: { name: "Nobody" },
    });
    const archive = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carriers/${unknown}/archive`,
    });

    expect(patch.statusCode).toBe(404);
    expect(patch.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(archive.statusCode).toBe(404);
    expect(archive.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(auditRecords).toHaveLength(0);
  });

  it("rejects invalid bodies and path ids", async () => {
    const id = await seedCustomer();
    const empty = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: {},
    });
    const unknownField = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${id}`,
      payload: { active: false },
    });
    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/customers/not-a-uuid",
      payload: { name: "Nobody" },
    });

    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
    expect(unknownField.statusCode).toBe(400);
    expect(badId.statusCode).toBe(400);
  });

  it("returns 409 when an updated code or sku already exists", async () => {
    const first = await seedCustomer({ code: "CUS-DUP" });
    const second = await seedCustomer();
    const customer = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${second}`,
      payload: { code: "CUS-DUP" },
    });

    expect(customer.statusCode).toBe(409);
    expect(customer.json()).toMatchObject({ error: { code: "CONFLICT" } });
    expect(first).not.toBe(second);
  });
});
