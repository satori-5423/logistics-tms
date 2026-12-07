import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Principal } from "@logistics/contracts";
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

const now = "2026-12-16T00:00:00.000Z";

describe.skipIf(!databaseReady)("integration API access", () => {
  const tenantId = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const itemId = randomUUID();

  const integrationPrincipal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "erp-order-intake",
    roles: ["integration"],
    permissions: ["orders:read", "orders:write"],
  };
  const readOnlyIntegration: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "erp-order-readonly",
    roles: ["integration"],
    permissions: ["orders:read"],
  };

  let sequence = 0;
  let events: string[] = [];
  const apps: OrdersTestApp[] = [];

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

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await deleteTenantData(pool, [tenantId]);
    sequence = 0;
    events = [];
  });

  afterAll(async () => {
    if (databaseReady) await pool.end();
  });

  function orderBody(quantity: number) {
    return {
      customerId,
      warehouseId,
      lines: [{ itemId, quantity }],
    };
  }

  async function buildApp(initial: Principal): Promise<OrdersTestApp> {
    const ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantId,
      events: { publish: async (_db, event) => { events.push(event.name); } },
      clock: { now: () => new Date(now) },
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
    });
    const app = await createOrdersTestApp(ctx, initial);
    apps.push(app);
    return app;
  }

  it("creates an order and reads it back with only the integration role", async () => {
    const app = await buildApp(integrationPrincipal);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      payload: orderBody(3),
    });
    expect(created.statusCode).toBe(201);
    const order = created.json() as { id: string; reference: string; customerId: string };
    expect(order.customerId).toBe(customerId);
    expect(order.reference).toMatch(/^ORD-/);

    const loaded = await app.inject({ method: "GET", url: `/api/v1/orders/${order.id}` });
    expect(loaded.statusCode).toBe(200);
    expect(loaded.json()).toMatchObject({
      id: order.id,
      reference: order.reference,
      customerId,
    });
  });

  it("replays the same idempotency key without creating a duplicate order", async () => {
    const app = await buildApp(integrationPrincipal);
    const headers = { "idempotency-key": "erp-retry-1" };

    const first = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(2) });
    expect(first.statusCode).toBe(201);
    const firstOrder = first.json() as { id: string; reference: string };

    const retry = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(2) });
    expect(retry.statusCode).toBe(201);
    expect(retry.json()).toMatchObject({
      id: firstOrder.id,
      reference: firstOrder.reference,
    });

    const orders = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.sales_order where tenant_id = $1`,
      [tenantId],
    );
    expect(orders.rows[0]?.total).toBe(1);
    const keys = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.idempotency where tenant_id = $1 and key = $2`,
      [tenantId, "erp-retry-1"],
    );
    expect(keys.rows[0]?.total).toBe(1);
    expect(events).toEqual(["order.created"]);
  });

  it("rejects the same idempotency key with a different payload", async () => {
    const app = await buildApp(integrationPrincipal);
    const headers = { "idempotency-key": "erp-conflict-1" };

    const first = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(1) });
    expect(first.statusCode).toBe(201);

    const conflict = await app.inject({ method: "POST", url: "/api/v1/orders", headers, payload: orderBody(2) });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error).toMatchObject({ code: "CONFLICT" });

    const orders = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.sales_order where tenant_id = $1`,
      [tenantId],
    );
    expect(orders.rows[0]?.total).toBe(1);
    expect(events).toEqual(["order.created"]);
  });

  it("rejects order creation when the caller lacks orders:write", async () => {
    const app = await buildApp(integrationPrincipal);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      payload: orderBody(1),
    });
    expect(created.statusCode).toBe(201);
    const orderId = (created.json() as { id: string }).id;

    app.setPrincipal(readOnlyIntegration);
    const readable = await app.inject({ method: "GET", url: `/api/v1/orders/${orderId}` });
    expect(readable.statusCode).toBe(200);

    const forbidden = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      payload: orderBody(1),
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error).toMatchObject({
      code: "FORBIDDEN",
      message: "missing permission: orders:write",
    });
  });
});
