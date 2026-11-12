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

describeWithDb("order templates", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const itemId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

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
  let audits: Array<Record<string, unknown>> = [];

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
    await pool.query(`delete from orders.order_template where tenant_id in ($1, $2)`, [tenantA, tenantB]);
    sequence = 0;
    events = [];
    audits = [];
  });

  afterAll(async () => {
    await pool.end();
  });

  function orderPayload(quantity = 1) {
    return {
      customerId,
      warehouseId,
      lines: [{ itemId, quantity }],
    };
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
        audit: {
          record: async (input: Record<string, unknown>) => {
            audits.push(input);
          },
        },
      },
    } as unknown as ModuleContext;

    registerOrderRoutes(server, ctx);
    await server.ready();
    app = server;
    return server;
  }

  function templateBody(overrides: Record<string, unknown> = {}) {
    return {
      name: "Weekly restock",
      cadence: "WEEKLY",
      nextRunOn: "2026-12-14",
      payload: orderPayload(),
      active: true,
      ...overrides,
    };
  }

  it("supports template CRUD", async () => {
    const server = await buildApp(staffA);

    const created = await server.inject({ method: "POST", url: "/api/v1/order-templates", payload: templateBody() });
    expect(created.statusCode).toBe(201);
    const template = created.json() as {
      id: string;
      name: string;
      cadence: string;
      nextRunOn: string;
      active: boolean;
      payload: { customerId: string };
    };
    expect(template.name).toBe("Weekly restock");
    expect(template.cadence).toBe("WEEKLY");
    expect(template.nextRunOn).toBe("2026-12-14");
    expect(template.active).toBe(true);
    expect(template.payload.customerId).toBe(customerId);

    const listed = await server.inject({ method: "GET", url: "/api/v1/order-templates" });
    expect(listed.statusCode).toBe(200);
    expect((listed.json() as { items: unknown[] }).items).toHaveLength(1);

    const updated = await server.inject({
      method: "PATCH",
      url: `/api/v1/order-templates/${template.id}`,
      payload: { name: "Renamed", cadence: "DAILY", nextRunOn: "2026-12-20", active: false },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      name: "Renamed",
      cadence: "DAILY",
      nextRunOn: "2026-12-20",
      active: false,
    });

    const deleted = await server.inject({ method: "DELETE", url: `/api/v1/order-templates/${template.id}` });
    expect(deleted.statusCode).toBe(200);
    const afterDelete = await server.inject({ method: "GET", url: "/api/v1/order-templates" });
    expect((afterDelete.json() as { items: unknown[] }).items).toHaveLength(0);
    expect(audits.map((entry) => entry["action"])).toEqual([
      "order_template.create",
      "order_template.update",
      "order_template.delete",
    ]);
  });

  it("rejects duplicate names and invalid payloads", async () => {
    const server = await buildApp(staffA);
    const first = await server.inject({ method: "POST", url: "/api/v1/order-templates", payload: templateBody() });
    expect(first.statusCode).toBe(201);

    const duplicate = await server.inject({ method: "POST", url: "/api/v1/order-templates", payload: templateBody() });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error).toMatchObject({ code: "CONFLICT" });

    const invalid = await server.inject({
      method: "POST",
      url: "/api/v1/order-templates",
      payload: templateBody({ name: "Invalid", payload: { customerId, warehouseId, lines: [] } }),
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("returns only active templates due by asOf", async () => {
    const server = await buildApp(staffA);
    await server.inject({
      method: "POST",
      url: "/api/v1/order-templates",
      payload: templateBody({ name: "Due active", nextRunOn: "2026-12-10" }),
    });
    await server.inject({
      method: "POST",
      url: "/api/v1/order-templates",
      payload: templateBody({ name: "Due inactive", nextRunOn: "2026-12-01", active: false }),
    });
    await server.inject({
      method: "POST",
      url: "/api/v1/order-templates",
      payload: templateBody({ name: "Future", nextRunOn: "2026-12-30" }),
    });

    const due = await server.inject({ method: "GET", url: "/api/v1/order-templates/due?asOf=2026-12-15" });
    expect(due.statusCode).toBe(200);
    const body = due.json() as { asOf: string; items: Array<{ name: string }> };
    expect(body.asOf).toBe("2026-12-15");
    expect(body.items.map((template) => template.name)).toEqual(["Due active"]);
  });

  it("instantiates a template and advances the cadence", async () => {
    const server = await buildApp(staffA);
    const created = await server.inject({
      method: "POST",
      url: "/api/v1/order-templates",
      payload: templateBody({ cadence: "WEEKLY", nextRunOn: "2026-12-14" }),
    });
    const templateId = (created.json() as { id: string }).id;

    const first = await server.inject({
      method: "POST",
      url: `/api/v1/order-templates/${templateId}/instantiate`,
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as {
      order: { id: string; reference: string };
      template: { nextRunOn: string };
    };
    expect(firstBody.order.reference).toMatch(/^ORD-\d{4}-\d{6}$/);
    expect(firstBody.template.nextRunOn).toBe("2026-12-21");
    expect(events.map((event) => event.name)).toEqual(["order.created"]);

    const second = await server.inject({
      method: "POST",
      url: `/api/v1/order-templates/${templateId}/instantiate`,
    });
    expect(second.statusCode).toBe(200);
    expect((second.json() as { template: { nextRunOn: string } }).template.nextRunOn).toBe("2026-12-28");

    const orders = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.sales_order where tenant_id = $1`,
      [tenantA],
    );
    expect(orders.rows[0]?.total).toBe(2);
    expect(audits.filter((entry) => entry["action"] === "order_template.instantiate")).toHaveLength(2);
  });

  it("clamps monthly cadence to the end of the next month", async () => {
    const server = await buildApp(staffA);
    const created = await server.inject({
      method: "POST",
      url: "/api/v1/order-templates",
      payload: templateBody({ name: "Monthly", cadence: "MONTHLY", nextRunOn: "2026-01-31" }),
    });
    const templateId = (created.json() as { id: string }).id;

    const response = await server.inject({
      method: "POST",
      url: `/api/v1/order-templates/${templateId}/instantiate`,
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { template: { nextRunOn: string } }).template.nextRunOn).toBe("2026-02-28");
  });

  it("does not advance nextRunOn when order creation fails", async () => {
    const server = await buildApp(staffA);
    const missingCustomer = randomUUID();
    const created = await server.inject({
      method: "POST",
      url: "/api/v1/order-templates",
      payload: templateBody({
        name: "Broken",
        nextRunOn: "2026-12-14",
        payload: { customerId: missingCustomer, warehouseId, lines: [{ itemId, quantity: 1 }] },
      }),
    });
    const templateId = (created.json() as { id: string }).id;

    const response = await server.inject({
      method: "POST",
      url: `/api/v1/order-templates/${templateId}/instantiate`,
    });
    expect(response.statusCode).toBe(404);

    const listed = await server.inject({ method: "GET", url: "/api/v1/order-templates" });
    const items = (listed.json() as { items: Array<{ id: string; nextRunOn: string }> }).items;
    expect(items.find((template) => template.id === templateId)?.nextRunOn).toBe("2026-12-14");
    expect(events).toHaveLength(0);
  });

  it("keeps templates tenant scoped", async () => {
    const serverA = await buildApp(staffA);
    const created = await serverA.inject({ method: "POST", url: "/api/v1/order-templates", payload: templateBody() });
    const templateId = (created.json() as { id: string }).id;
    await serverA.close();
    app = undefined;

    const serverB = await buildApp(staffB);
    const listed = await serverB.inject({ method: "GET", url: "/api/v1/order-templates" });
    expect((listed.json() as { items: unknown[] }).items).toHaveLength(0);

    const instantiate = await serverB.inject({
      method: "POST",
      url: `/api/v1/order-templates/${templateId}/instantiate`,
    });
    expect(instantiate.statusCode).toBe(404);
  });
});
