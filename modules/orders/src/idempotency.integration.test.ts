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

describeWithDb("order creation idempotency", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const itemId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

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
  let sequence = 0;
  let events: string[] = [];
  const apps: FastifyInstance[] = [];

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

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await pool.query(`delete from orders.idempotency where tenant_id in ($1, $2)`, [tenantA, tenantB]);
    await pool.query(`delete from orders.sales_order where tenant_id in ($1, $2)`, [tenantA, tenantB]);
    sequence = 0;
    events = [];
  });

  afterAll(async () => {
    await pool.end();
  });

  function orderBody(quantity: number) {
    return {
      customerId,
      warehouseId,
      lines: [{ itemId, quantity }],
    };
  }

  async function buildApp(initial: Principal) {
    let principal = initial;
    const app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = principal;
    });
    app.setErrorHandler((rawError, _request, reply) => {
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
        publish: async (_db: unknown, event: { name: string }) => {
          events.push(event.name);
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
          getCustomer: async () => customer,
          getWarehouse: async () => warehouse,
          getItem: async () => item,
          getDefaultCarrier: async () => null,
          getCarrier: async () => null,
          quoteCarrierRates: async () => [],
          customerNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, customer.name])),
          warehouseNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, warehouse.name])),
        },
        reference: {
          next: async () => {
            sequence += 1;
            return sequence;
          },
        },
      },
    } as unknown as ModuleContext;

    registerOrderRoutes(app, ctx);
    await app.ready();
    apps.push(app);
    return {
      app,
      setPrincipal: (next: Principal) => {
        principal = next;
      },
    };
  }

  it("replays the same key and request without inserting a duplicate", async () => {
    const { app } = await buildApp(staffA);
    const headers = { "idempotency-key": "retry-1" };

    const first = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(2) });
    expect(first.statusCode).toBe(201);
    const firstOrder = first.json() as { id: string; reference: string };

    const retry = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(2) });
    expect(retry.statusCode).toBe(201);
    expect((retry.json() as { id: string }).id).toBe(firstOrder.id);

    const orders = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.sales_order where tenant_id = $1`,
      [tenantA],
    );
    expect(orders.rows[0]?.total).toBe(1);
    const keys = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.idempotency where tenant_id = $1 and key = $2`,
      [tenantA, "retry-1"],
    );
    expect(keys.rows[0]?.total).toBe(1);
    expect(events).toEqual(["order.created"]);
  });

  it("rejects the same key with a different request body", async () => {
    const { app } = await buildApp(staffA);
    const headers = { "idempotency-key": "conflict-1" };

    const first = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(1) });
    expect(first.statusCode).toBe(201);

    const conflict = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(2) });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error).toMatchObject({ code: "CONFLICT" });

    const orders = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.sales_order where tenant_id = $1`,
      [tenantA],
    );
    expect(orders.rows[0]?.total).toBe(1);
  });

  it("scopes the same key to each tenant", async () => {
    const { app, setPrincipal } = await buildApp(staffA);
    const headers = { "idempotency-key": "shared-key" };

    const first = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(1) });
    expect(first.statusCode).toBe(201);
    const firstId = (first.json() as { id: string }).id;

    setPrincipal(staffB);
    const otherTenant = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(1) });
    expect(otherTenant.statusCode).toBe(201);
    expect((otherTenant.json() as { id: string }).id).not.toBe(firstId);

    const orders = await pool.query<{ tenant_id: string; total: number }>(
      `select tenant_id, count(*)::int as total from orders.sales_order
        where tenant_id in ($1, $2) group by tenant_id`,
      [tenantA, tenantB],
    );
    expect(orders.rows).toHaveLength(2);
    expect(orders.rows.every((row) => row.total === 1)).toBe(true);
    expect(events).toHaveLength(2);
  });

  it("keeps the existing behavior when no key is sent", async () => {
    const { app } = await buildApp(staffA);

    const first = await app.inject({ method: "POST", url: "/api/v1/orders", payload: orderBody(1) });
    const second = await app.inject({ method: "POST", url: "/api/v1/orders", payload: orderBody(1) });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect((second.json() as { id: string }).id).not.toBe((first.json() as { id: string }).id);
  });

  it("rejects an idempotency key longer than 200 characters", async () => {
    const { app } = await buildApp(staffA);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: { "idempotency-key": "x".repeat(201) },
      payload: orderBody(1),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Idempotency-Key must be at most 200 characters",
    });
  });
});
