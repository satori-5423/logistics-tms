import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Customer, Principal } from "@logistics/contracts";
import {
  createOrdersTestApp,
  createTestContext,
  createTestPool,
  deleteTenantData,
  prepareOrdersDatabase,
  type OrdersTestApp,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareOrdersDatabase(pool);

const now = "2026-12-09T00:00:00.000Z";

describe.skipIf(!databaseReady)("order list search", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const customerC = randomUUID();
  const warehouseId = randomUUID();

  const customers = new Map<string, Customer>([
    [
      customerA,
      { id: customerA, code: "CUST-ALPHA", name: "Aurora Retail", contactName: null, contactPhone: null, email: null, city: "Shanghai", createdAt: now },
    ],
    [
      customerB,
      { id: customerB, code: "CUST-BETA", name: "Blue Harbor", contactName: null, contactPhone: null, email: null, city: "Ningbo", createdAt: now },
    ],
    [
      customerC,
      { id: customerC, code: "CUST-GAMMA", name: "Crimson Supply", contactName: null, contactPhone: null, email: null, city: "Qingdao", createdAt: now },
    ],
  ]);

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

  let app: OrdersTestApp | undefined;

  beforeAll(async () => {
    await insertOrder(tenantA, "ORD-SEARCH-001", customerA, "CREATED");
    await insertOrder(tenantA, "ORD-SEARCH-002", customerB, "SHIPPED");
    await insertOrder(tenantA, "ORD-OTHER-003", customerA, "CREATED");
    await insertOrder(tenantB, "ORD-SEARCH-900", customerA, "CREATED");
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  afterAll(async () => {
    if (databaseReady) {
      await deleteTenantData(pool, [tenantA, tenantB]);
      await pool.end();
    }
  });

  async function insertOrder(tenantId: string, reference: string, customerId: string, status: string): Promise<void> {
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), tenantId, reference, customerId, warehouseId, status],
    );
  }

  async function buildApp(as: Principal): Promise<OrdersTestApp> {
    const ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantA,
      clock: { now: () => new Date(now) },
      ports: {
        mdm: {
          getCustomer: async (_tenantId: string, id: string) => customers.get(id) ?? null,
          customerNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, customers.get(id)?.name ?? id])),
          warehouseNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, "Warehouse"])),
        },
      },
    });
    app = await createOrdersTestApp(ctx, as);
    return app;
  }

  it("matches order references inside the tenant", async () => {
    const server = await buildApp(staffA);
    const response = await server.inject({ method: "GET", url: "/api/v1/orders?q=SEARCH" });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: Array<{ reference: string }>; total: number };
    expect(body.total).toBe(2);
    expect(body.items.map((item) => item.reference).sort()).toEqual(["ORD-SEARCH-001", "ORD-SEARCH-002"]);
  });

  it("matches customer code and name", async () => {
    const server = await buildApp(staffA);

    const byCode = await server.inject({ method: "GET", url: "/api/v1/orders?q=alpha" });
    expect(byCode.statusCode).toBe(200);
    expect((byCode.json() as { total: number }).total).toBe(2);

    const byName = await server.inject({ method: "GET", url: "/api/v1/orders?q=Blue" });
    expect(byName.statusCode).toBe(200);
    const body = byName.json() as { items: Array<{ reference: string }>; total: number };
    expect(body.total).toBe(1);
    expect(body.items[0]?.reference).toBe("ORD-SEARCH-002");
  });

  it("returns no rows when nothing matches", async () => {
    const server = await buildApp(staffA);
    const response = await server.inject({ method: "GET", url: "/api/v1/orders?q=NO-MATCH" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ items: [], total: 0 });
  });

  it("combines search with the status filter", async () => {
    const server = await buildApp(staffA);
    const response = await server.inject({ method: "GET", url: "/api/v1/orders?q=SEARCH&status=SHIPPED" });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: Array<{ reference: string }>; total: number };
    expect(body.total).toBe(1);
    expect(body.items[0]?.reference).toBe("ORD-SEARCH-002");
  });

  it("keeps tenant isolation", async () => {
    const server = await buildApp(staffB);
    const response = await server.inject({ method: "GET", url: "/api/v1/orders?q=SEARCH" });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: Array<{ reference: string }>; total: number };
    expect(body.total).toBe(1);
    expect(body.items[0]?.reference).toBe("ORD-SEARCH-900");
  });

  it("treats an empty search as no search", async () => {
    const server = await buildApp(staffA);
    const response = await server.inject({ method: "GET", url: "/api/v1/orders?q=" });

    expect(response.statusCode).toBe(200);
    expect((response.json() as { total: number }).total).toBe(3);
  });

  it("rejects a search longer than 100 characters", async () => {
    const server = await buildApp(staffA);
    const response = await server.inject({ method: "GET", url: `/api/v1/orders?q=${"x".repeat(101)}` });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
