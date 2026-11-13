import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOrderRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const now = "2026-12-09T00:00:00.000Z";

describeWithDb("order import validation", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const itemId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
  const header = "reference,customerId,warehouseId,itemId,quantity";

  const customer = {
    id: customerId,
    code: "CUS-1",
    name: "Aurora Retail",
    contactName: null,
    contactPhone: null,
    email: null,
    city: "Shanghai",
    createdAt: now,
  };
  const warehouse = {
    id: warehouseId,
    code: "WH-1",
    name: "Shanghai DC",
    city: "Shanghai",
    address: null,
    active: true,
    createdAt: now,
  };
  const item = {
    id: itemId,
    sku: "SKU-1",
    name: "Widget",
    unit: "PCS",
    weightKg: 1,
    volumeM3: 0.1,
    batchTracked: false,
    expiryTracked: false,
  };

  const staffA: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "staff-a",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };
  const staffB: Principal = {
    userId: randomUUID(),
    tenantId: tenantB,
    username: "staff-b",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };

  let pool: Pool;
  let app: FastifyInstance | undefined;
  let sequence = 0;
  let events: Array<{ name: string; payload: unknown }> = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await pool.query(`delete from orders.sales_order where tenant_id in ($1, $2)`, [tenantA, tenantB]);
    sequence = 0;
    events = [];
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertOrder(tenantId: string, reference: string): Promise<void> {
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, 'CREATED')`,
      [randomUUID(), tenantId, reference, customerId, warehouseId],
    );
  }

  async function orderCount(tenantId: string): Promise<number> {
    const { rows } = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.sales_order where tenant_id = $1`,
      [tenantId],
    );
    return rows[0]?.total ?? 0;
  }

  async function buildApp(as: Principal): Promise<FastifyInstance> {
    const server = Fastify();
    server.decorateRequest("principal", null);
    server.addHook("onRequest", async (request) => {
      request.principal = as;
    });
    server.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { statusCode?: number };
      if (error instanceof AppError) {
        reply.status(error.status).send({ error: { code: error.code, message: error.message } });
        return;
      }
      reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
    });

    const ctx = {
      db: pool,
      events: {
        publish: async (_db: unknown, event: { name: string; payload: unknown }) => {
          events.push(event);
        },
      },
      clock: { now: () => new Date(now) },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantA,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: true,
      },
      ports: {
        mdm: {
          getCustomer: async (_tenantId: string, id: string) => (id === customerId ? customer : null),
          getWarehouse: async (_tenantId: string, id: string) => (id === warehouseId ? warehouse : null),
          getItem: async (_tenantId: string, id: string) => (id === itemId ? item : null),
          customerNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, customer.name])),
          warehouseNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, warehouse.name])),
        },
        reference: {
          next: async () => {
            sequence += 1;
            return sequence;
          },
        },
        audit: { record: async () => undefined },
      },
    } as unknown as ModuleContext;

    registerOrderRoutes(server, ctx);
    await server.ready();
    app = server;
    return server;
  }

  it("returns a dry-run report without writing orders or events", async () => {
    const server = await buildApp(staffA);
    await insertOrder(tenantA, "ORD-EXIST-1");
    const csv = [header, `NEW-1,${customerId},${warehouseId},${itemId},1`, `NEW-2,${customerId},${warehouseId},${itemId},2`].join("\n");

    const response = await server.inject({
      method: "POST",
      url: "/api/v1/orders/import?dryRun=true",
      payload: { csv },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      total: number;
      valid: number;
      invalid: number;
      rows: Array<{ line: number; status: string; errors: string[]; reference?: string }>;
    };
    expect(body).toMatchObject({ total: 2, valid: 2, invalid: 0 });
    expect(body.rows.map((row) => row.status)).toEqual(["VALID", "VALID"]);
    expect(body.rows.map((row) => row.reference)).toEqual(["NEW-1", "NEW-2"]);
    expect(await orderCount(tenantA)).toBe(1);
    expect(events).toHaveLength(0);
  });

  it("reports schema, master-data and duplicate reference errors", async () => {
    const server = await buildApp(staffA);
    await insertOrder(tenantA, "ORD-EXIST-1");
    const missingCustomer = randomUUID();
    const csv = [
      header,
      `NEW-3,${customerId},${warehouseId},${itemId},1`,
      `${customerId},${warehouseId},${itemId},`,
      `NEW-4,${missingCustomer},${warehouseId},${itemId},1`,
      `NEW-3,${customerId},${warehouseId},${itemId},2`,
      `ORD-EXIST-1,${customerId},${warehouseId},${itemId},3`,
    ].join("\n");

    const response = await server.inject({
      method: "POST",
      url: "/api/v1/orders/import/validate",
      payload: { csv },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      total: number;
      valid: number;
      invalid: number;
      rows: Array<{ line: number; status: string; errors: string[]; reference?: string }>;
    };
    expect(body).toMatchObject({ total: 5, valid: 1, invalid: 4 });
    expect(body.rows.map((row) => row.status)).toEqual(["VALID", "INVALID", "INVALID", "INVALID", "INVALID"]);
    expect(body.rows[1]?.errors.join(" ")).toContain("quantity");
    expect(body.rows[2]?.errors.join(" ")).toContain("customer not found");
    expect(body.rows[3]?.errors.join(" ")).toContain("duplicate order reference");
    expect(body.rows[4]?.errors.join(" ")).toContain("order reference already exists");
    expect(await orderCount(tenantA)).toBe(1);
  });

  it("reuses validation for real import and skips invalid rows", async () => {
    const server = await buildApp(staffA);
    await insertOrder(tenantA, "ORD-EXIST-1");
    const csv = [
      header,
      `NEW-5,${customerId},${warehouseId},${itemId},1`,
      `ORD-EXIST-1,${customerId},${warehouseId},${itemId},2`,
      `${customerId},${warehouseId},${itemId},`,
    ].join("\n");

    const response = await server.inject({
      method: "POST",
      url: "/api/v1/orders/import",
      payload: { csv },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      total: number;
      imported: number;
      failed: number;
      rows: Array<{ row: number; status: string; reference?: string; error?: { code: string } }>;
    };
    expect(body).toMatchObject({ total: 3, imported: 1, failed: 2 });
    expect(body.rows[0]).toMatchObject({ status: "imported", reference: "NEW-5" });
    expect(body.rows[1]).toMatchObject({ status: "failed", error: { code: "CONFLICT" } });
    expect(body.rows[2]).toMatchObject({ status: "failed", error: { code: "VALIDATION_FAILED" } });
    expect(await orderCount(tenantA)).toBe(2);
    expect(events).toHaveLength(1);
  });

  it("keeps duplicate reference checks tenant scoped", async () => {
    await insertOrder(tenantA, "ORD-SHARED");
    const serverB = await buildApp(staffB);
    const csv = [header, `ORD-SHARED,${customerId},${warehouseId},${itemId},1`].join("\n");

    const response = await serverB.inject({
      method: "POST",
      url: "/api/v1/orders/import?dryRun=true",
      payload: { csv },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ total: 1, valid: 1, invalid: 0 });
  });

  it("rejects an empty csv", async () => {
    const server = await buildApp(staffA);
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/orders/import/validate",
      payload: { csv: "" },
    });
    expect(response.statusCode).toBe(400);
  });
});
