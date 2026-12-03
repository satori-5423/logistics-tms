import { randomUUID } from "node:crypto";
import type { DomainEventInput, Principal } from "@logistics/contracts";
import type { FastifyInstance } from "fastify";
import { PDFDocument } from "pdf-lib";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ChargePreviewService } from "./charge-preview-service.ts";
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
const events: DomainEventInput[] = [];

const items = new Map<string, { id: string; weightKg: number; volumeM3: number }>([
  [itemA, { id: itemA, weightKg: 2.5, volumeM3: 0.1 }],
]);
const warehouses = new Map<string, { id: string; city: string }>([
  [warehouseA, { id: warehouseA, city: "Shanghai" }],
  [warehouseB, { id: warehouseB, city: "Beijing" }],
]);
const customers = new Map<string, { id: string; name: string }>([
  [customerA, { id: customerA, name: "Acme Logistics" }],
  [customerB, { id: customerB, name: "Northwind Foods" }],
]);

const databaseReady = await prepareBillingDatabase(pool);
const rates = new RateService(new RateRepository(pool));

function makeApp(principal: Principal): FastifyInstance {
  return createBillingTestApp(pool, principal, {
    tenantId: tenantA,
    clock: () => new Date("2026-12-10T10:00:00.000Z"),
    publishedEvents: events,
    ports: {
      mdm: {
        getCustomer: async (_tenant: string, id: string) => customers.get(id) ?? null,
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

const body = (warehouseId: string) => ({
  warehouseId,
  lines: [{ itemId: itemA, quantity: 1 }],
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
});

afterAll(async () => {
  if (databaseReady) {
    await deleteBillingTenantRows(pool, "rate_card", [tenantA, tenantB]);
    await deleteBillingTenantRows(pool, "charge", [tenantA, tenantB]);
    await deleteBillingTenantRows(pool, "margin_daily", [tenantA, tenantB]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("customer quote PDF", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("streams a PDF priced with the logged-in customer and previewDraft", async () => {
    const spy = vi.spyOn(ChargePreviewService.prototype, "previewDraft");
    const app = makeApp(customerPrincipal(tenantA, customerA));
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/customer/quotes/pdf",
      payload: body(warehouseA),
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(response.headers["content-disposition"]).toBe(
      'attachment; filename="freight-quote-2026-12-10.pdf"',
    );
    expect(response.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await PDFDocument.load(response.rawPayload)).getPageCount()).toBe(1);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      tenantA,
      expect.objectContaining({ customerId: customerA, warehouseId: warehouseA }),
    );
    const quote = await spy.mock.results[0]!.value;
    expect(quote.amount).toEqual({ amount: 2500, currency: "CNY" });
    spy.mockRestore();
    await app.close();
  });

  it("renders the flat fallback when no rate matches", async () => {
    const app = makeApp(customerPrincipal(tenantB, customerB));
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/customer/quotes/pdf",
      payload: body(warehouseB),
    });
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    await app.close();
  });

  it("requires a bound customer and valid draft references", async () => {
    const staffApp = makeApp({
      userId: randomUUID(),
      tenantId: tenantA,
      username: "finance",
      roles: ["finance"],
      permissions: ["billing:read", "billing:write"],
    });
    await staffApp.ready();
    expect(
      (
        await staffApp.inject({
          method: "POST",
          url: "/api/v1/customer/quotes/pdf",
          payload: body(warehouseA),
        })
      ).statusCode,
    ).toBe(403);
    await staffApp.close();

    const app = makeApp(customerPrincipal(tenantA, customerA));
    await app.ready();
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/customer/quotes/pdf",
          payload: body(randomUUID()),
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/customer/quotes/pdf",
          payload: { warehouseId: warehouseA, lines: [{ itemId: randomUUID(), quantity: 1 }] },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/customer/quotes/pdf",
          payload: { warehouseId: warehouseA, lines: [] },
        })
      ).statusCode,
    ).toBe(400);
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
      url: "/api/v1/customer/quotes/pdf",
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
