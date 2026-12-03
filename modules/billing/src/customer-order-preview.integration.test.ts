import { randomUUID } from "node:crypto";
import type { DomainEventInput, Principal } from "@logistics/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";
import { createBillingTestApp, createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

const pool = createTestPool();
const tenantA = randomUUID();
const tenantB = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
const warehouseA = randomUUID();
const warehouseB = randomUUID();
const itemA = randomUUID();
const items = new Map<string, { id: string; weightKg: number; volumeM3: number }>([
  [itemA, { id: itemA, weightKg: 2.5, volumeM3: 0.1 }],
]);
const warehouses = new Map<string, { id: string; city: string }>([
  [warehouseA, { id: warehouseA, city: "Shanghai" }],
  [warehouseB, { id: warehouseB, city: "Beijing" }],
]);
const customers = new Set<string>([customerA, customerB]);
const events: DomainEventInput[] = [];

const databaseReady = await prepareBillingDatabase(pool);
const rates = new RateService(new RateRepository(pool));

function makeApp(principal: Principal): FastifyInstance {
  return createBillingTestApp(pool, principal, {
    tenantId: tenantA,
    clock: () => new Date("2026-12-10T10:00:00.000Z"),
    publishedEvents: events,
    ports: {
      mdm: {
        getCustomer: async (_tenant: string, id: string) => (customers.has(id) ? { id } : null),
        getWarehouse: async (_tenant: string, id: string) => warehouses.get(id) ?? null,
        getItem: async (_tenant: string, id: string) => items.get(id) ?? null,
      },
      orders: {
        getOrderCustomer: async () => null,
        getShipmentMetrics: async () => null,
      },
      transport: { getByWaybillNo: async () => null },
      outbound: { list: async () => [] },
    },
  });
}

function customerPrincipal(tenant: string, customerId: string): Principal {
  return {
    userId: randomUUID(),
    tenantId: tenant,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    customerId,
  };
}

const body = (warehouseId: string, overrides: Record<string, unknown> = {}) => ({
  warehouseId,
  lines: [{ itemId: itemA, quantity: 1 }],
  ...overrides,
});

beforeAll(async () => {
  if (!databaseReady) return;
  const card = await rates.createCard(tenantA, { name: "Default" });
  await rates.createRule(tenantA, {
    rateCardId: card.id,
    name: "Weight",
    basis: "WEIGHT",
    unitPrice: { amount: 1000, currency: "CNY" },
    minimumCharge: { amount: 0, currency: "CNY" },
  });
  const customerCard = await rates.createCard(tenantA, {
    name: "Customer B",
    customerId: customerB,
  });
  await rates.createRule(tenantA, {
    rateCardId: customerCard.id,
    name: "Customer B weight",
    basis: "WEIGHT",
    unitPrice: { amount: 9999, currency: "CNY" },
    minimumCharge: { amount: 0, currency: "CNY" },
  });
});

afterAll(async () => {
  if (databaseReady) {
    await deleteBillingTenantRows(pool, "rate_card", [tenantA, tenantB]);
    await deleteBillingTenantRows(pool, "charge", [tenantA, tenantB]);
    await deleteBillingTenantRows(pool, "margin_daily", [tenantA, tenantB]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("customer order price preview", () => {
  it("prices a draft with the logged-in customer even when the body names another", async () => {
    const app = makeApp(customerPrincipal(tenantA, customerA));
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/customer/orders/preview",
      payload: body(warehouseA, { customerId: customerB }),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      basis: "WEIGHT",
      billableQuantity: 2.5,
      amount: { amount: 2500, currency: "CNY" },
    });
    expect((response.json() as { rateCardId: string }).rateCardId).toBeTruthy();
    await app.close();
  });

  it("falls back to the flat fee when no rate matches", async () => {
    const app = makeApp(customerPrincipal(tenantB, customerB));
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/customer/orders/preview",
      payload: body(warehouseB),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      basis: "FLAT",
      rateCardId: null,
      amount: { amount: 5000, currency: "CNY" },
    });
    await app.close();
  });

  it("requires a bound customer and validates warehouse and items", async () => {
    const staffApp = makeApp({
      userId: randomUUID(),
      tenantId: tenantA,
      username: "finance",
      roles: ["finance"],
      permissions: ["billing:read", "billing:write"],
    });
    await staffApp.ready();
    const forbidden = await staffApp.inject({
      method: "POST",
      url: "/api/v1/customer/orders/preview",
      payload: body(warehouseA),
    });
    expect(forbidden.statusCode).toBe(403);
    await staffApp.close();

    const app = makeApp(customerPrincipal(tenantA, customerA));
    await app.ready();
    const unknownWarehouse = await app.inject({
      method: "POST",
      url: "/api/v1/customer/orders/preview",
      payload: body(randomUUID()),
    });
    expect(unknownWarehouse.statusCode).toBe(404);

    const unknownItem = await app.inject({
      method: "POST",
      url: "/api/v1/customer/orders/preview",
      payload: { warehouseId: warehouseA, lines: [{ itemId: randomUUID(), quantity: 1 }] },
    });
    expect(unknownItem.statusCode).toBe(404);

    const emptyLines = await app.inject({
      method: "POST",
      url: "/api/v1/customer/orders/preview",
      payload: { warehouseId: warehouseA, lines: [] },
    });
    expect(emptyLines.statusCode).toBe(400);
    await app.close();
  });

  it("does not create charges or publish events", async () => {
    const before = await pool.query<{ count: number }>(
      `select count(*)::int as count from billing.charge where tenant_id = $1`,
      [tenantA],
    );
    const app = makeApp(customerPrincipal(tenantA, customerA));
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/customer/orders/preview",
      payload: body(warehouseA),
    });
    expect(response.statusCode).toBe(200);
    await app.close();

    const after = await pool.query<{ count: number }>(
      `select count(*)::int as count from billing.charge where tenant_id = $1`,
      [tenantA],
    );
    expect(after.rows[0]!.count).toBe(before.rows[0]!.count);
    expect(events).toEqual([]);
  });
});
