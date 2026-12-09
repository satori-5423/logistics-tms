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

describeWithDb("order list customer filter", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const otherCustomerId = randomUUID();
  const otherWarehouseId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;

  const staff: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "staff",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };
  const customer: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    customerId: customerA,
  };
  const otherStaff: Principal = {
    userId: randomUUID(),
    tenantId: otherTenantId,
    username: "other-staff",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    for (const customerId of [customerA, customerB]) {
      await pool.query(
        `insert into orders.sales_order
           (id, tenant_id, reference, customer_id, warehouse_id, status)
         values ($1, $2, $3, $4, $5, 'CREATED')`,
        [randomUUID(), tenantId, `ORD-${customerId.slice(0, 6)}`, customerId, randomUUID()],
      );
    }
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, 'CREATED')`,
      [randomUUID(), otherTenantId, "ORD-OTHER", otherCustomerId, otherWarehouseId],
    );
  });

  afterAll(async () => {
    await pool.query(`delete from orders.sales_order where tenant_id in ($1, $2)`, [tenantId, otherTenantId]);
    await pool.end();
  });

  afterEach(async () => {
    await app.close();
  });

  async function buildApp(as: Principal): Promise<void> {
    principal = as;
    app = Fastify();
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
        publicTrackingEnabled: true,
      },
      ports: {
        mdm: {
          customerNames: async (mdmTenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, `${mdmTenantId}:customer-${id.slice(0, 4)}`])),
          warehouseNames: async (mdmTenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, `${mdmTenantId}:warehouse-${id.slice(0, 4)}`])),
        },
      },
    } as unknown as ModuleContext;
    registerOrderRoutes(app, ctx);
    await app.ready();
  }

  it("filters by customerId for staff", async () => {
    await buildApp(staff);
    const response = await app.inject({ method: "GET", url: `/api/v1/orders?customerId=${customerA}` });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: Array<{ customerId: string }>; total: number };
    expect(body.total).toBe(1);
    expect(body.items[0]?.customerId).toBe(customerA);
  });

  it("keeps the customer scope even when another customerId is requested", async () => {
    await buildApp(customer);
    const response = await app.inject({ method: "GET", url: `/api/v1/orders?customerId=${customerB}` });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it("resolves master data names with the caller tenant", async () => {
    await buildApp(otherStaff);
    const response = await app.inject({ method: "GET", url: "/api/v1/orders" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      items: Array<{ customerId: string; customerName: string; warehouseName: string }>;
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.customerId).toBe(otherCustomerId);
    expect(body.items[0]?.customerName).toBe(`${otherTenantId}:customer-${otherCustomerId.slice(0, 4)}`);
    expect(body.items[0]?.warehouseName).toBe(`${otherTenantId}:warehouse-${otherWarehouseId.slice(0, 4)}`);
    expect(body.items[0]?.customerName).not.toContain(tenantId);
  });
});
