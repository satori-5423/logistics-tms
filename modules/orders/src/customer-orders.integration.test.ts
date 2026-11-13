import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Customer, ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOrderRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const now = "2026-12-09T00:00:00.000Z";

describeWithDb("customer self-service orders", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const warehouseId = randomUUID();
  const itemId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

  const customers = new Map<string, Customer>([
    [
      customerA,
      {
        id: customerA,
        code: "CUS-A",
        name: "Aurora Retail",
        contactName: null,
        contactPhone: null,
        email: null,
        city: "Shanghai",
        createdAt: now,
      },
    ],
    [
      customerB,
      {
        id: customerB,
        code: "CUS-B",
        name: "Blue Harbor",
        contactName: null,
        contactPhone: null,
        email: null,
        city: "Ningbo",
        createdAt: now,
      },
    ],
  ]);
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

  const customerAPrincipal: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "customer-a",
    roles: ["customer"],
    permissions: [],
    customerId: customerA,
  };
  const unboundCustomer: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "unbound",
    roles: ["customer"],
    permissions: [],
  };
  const staff: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "staff",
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

  async function insertOrder(tenantId: string, customerId: string, status = "CREATED"): Promise<string> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, $6)`,
      [orderId, tenantId, `ORD-${orderId}`, customerId, warehouseId, status],
    );
    return orderId;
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
          getCustomer: async (_tenantId: string, id: string) => customers.get(id) ?? null,
          getWarehouse: async (_tenantId: string, id: string) => (id === warehouseId ? warehouse : null),
          getItem: async (_tenantId: string, id: string) => (id === itemId ? item : null),
          customerNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, customers.get(id)?.name ?? id])),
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

  it("creates an order for the bound customer", async () => {
    const server = await buildApp(customerAPrincipal);
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/customer/orders",
      payload: { warehouseId, lines: [{ itemId, quantity: 2 }] },
    });

    expect(response.statusCode).toBe(201);
    const order = response.json() as { id: string; customerId: string; status: string; reference: string };
    expect(order.customerId).toBe(customerA);
    expect(order.status).toBe("CREATED");
    expect(order.reference).toMatch(/^ORD-\d{4}-\d{6}$/);
    expect(events.map((event) => event.name)).toEqual(["order.created"]);

    const { rows } = await pool.query<{ customer_id: string }>(
      `select customer_id from orders.sales_order where tenant_id = $1 and id = $2`,
      [tenantA, order.id],
    );
    expect(rows[0]?.customer_id).toBe(customerA);
  });

  it("ignores a client supplied customerId", async () => {
    const server = await buildApp(customerAPrincipal);
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/customer/orders",
      payload: { customerId: customerB, warehouseId, lines: [{ itemId, quantity: 1 }] },
    });

    expect(response.statusCode).toBe(201);
    expect((response.json() as { customerId: string }).customerId).toBe(customerA);
  });

  it("lists only the current customer's orders with pagination and status", async () => {
    await insertOrder(tenantA, customerA, "CREATED");
    await insertOrder(tenantA, customerA, "SHIPPED");
    await insertOrder(tenantA, customerB, "CREATED");
    const server = await buildApp(customerAPrincipal);

    const firstPage = await server.inject({ method: "GET", url: "/api/v1/customer/orders?pageSize=1" });
    expect(firstPage.statusCode).toBe(200);
    const firstBody = firstPage.json() as { items: Array<{ customerId: string }>; page: number; pageSize: number; total: number };
    expect(firstBody).toMatchObject({ page: 1, pageSize: 1, total: 2 });
    expect(firstBody.items).toHaveLength(1);
    expect(firstBody.items[0]?.customerId).toBe(customerA);

    const secondPage = await server.inject({ method: "GET", url: "/api/v1/customer/orders?page=2&pageSize=1" });
    expect(secondPage.statusCode).toBe(200);
    expect((secondPage.json() as { items: Array<{ customerId: string }> }).items[0]?.customerId).toBe(customerA);

    const filtered = await server.inject({ method: "GET", url: "/api/v1/customer/orders?status=SHIPPED" });
    expect(filtered.statusCode).toBe(200);
    expect((filtered.json() as { total: number }).total).toBe(1);
  });

  it("returns only the current customer's order detail", async () => {
    const ownOrder = await insertOrder(tenantA, customerA);
    const otherOrder = await insertOrder(tenantA, customerB);
    const otherTenantOrder = await insertOrder(tenantB, customerA);
    const server = await buildApp(customerAPrincipal);

    const own = await server.inject({ method: "GET", url: `/api/v1/customer/orders/${ownOrder}` });
    expect(own.statusCode).toBe(200);
    expect((own.json() as { customerId: string }).customerId).toBe(customerA);

    const other = await server.inject({ method: "GET", url: `/api/v1/customer/orders/${otherOrder}` });
    expect(other.statusCode).toBe(404);

    const otherTenant = await server.inject({ method: "GET", url: `/api/v1/customer/orders/${otherTenantOrder}` });
    expect(otherTenant.statusCode).toBe(404);
  });

  it("rejects unbound customer accounts", async () => {
    const server = await buildApp(unboundCustomer);
    const list = await server.inject({ method: "GET", url: "/api/v1/customer/orders" });
    expect(list.statusCode).toBe(403);

    const create = await server.inject({
      method: "POST",
      url: "/api/v1/customer/orders",
      payload: { warehouseId, lines: [{ itemId, quantity: 1 }] },
    });
    expect(create.statusCode).toBe(403);
  });

  it("rejects staff accounts on customer routes", async () => {
    const server = await buildApp(staff);
    const response = await server.inject({ method: "GET", url: "/api/v1/customer/orders" });
    expect(response.statusCode).toBe(403);
  });

  it("keeps the customer list scoped to the tenant", async () => {
    await insertOrder(tenantB, customerA);
    const server = await buildApp(customerAPrincipal);
    const response = await server.inject({ method: "GET", url: "/api/v1/customer/orders" });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { total: number }).total).toBe(0);
  });
});
