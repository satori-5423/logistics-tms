import { randomUUID } from "node:crypto";
import type { Principal, Shipment, Waybill } from "@logistics/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";
import { createBillingTestApp, createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

const pool = createTestPool();
const tenantId = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
const warehouseId = randomUUID();
const itemId = randomUUID();
const orderA = randomUUID();
const orderB = randomUUID();
const waybillA = "WB-2026-000101";
const waybillB = "WB-2026-000102";

let cardId: string;
let routeRuleId: string;
let app: FastifyInstance;

const databaseReady = await prepareBillingDatabase(pool, { includePlatform: true });
const rates = new RateService(new RateRepository(pool));

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const viewer: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "staff",
  roles: ["staff"],
  permissions: ["billing:read"],
};

function makeApp(principal: Principal): FastifyInstance {
  const waybill = (waybillNo: string, orderId: string): Waybill => ({
    id: randomUUID(),
    tenantId,
    waybillNo,
    orderId,
    customerId: orderId === orderA ? customerA : customerB,
    carrierId: randomUUID(),
    carrierName: "Carrier A",
    status: "DELIVERED",
    originCity: "Shanghai",
    destinationCity: "Beijing",
    estimatedDelivery: null,
    createdAt: "2026-12-09T10:00:00.000Z",
  });
  const shipment = (orderId: string, waybillNo: string): Shipment => ({
    id: randomUUID(),
    orderId,
    warehouseId,
    status: "DELIVERED",
    waybillNo,
    createdAt: "2026-12-09T10:00:00.000Z",
  });

  return createBillingTestApp(pool, principal, {
    tenantId,
    ports: {
      orders: {
        getOrderCustomer: async (_tenant: string, orderId: string) =>
          orderId === orderA ? customerA : orderId === orderB ? customerB : null,
        getShipmentMetrics: async (_tenant: string, orderId: string) =>
          orderId === orderA || orderId === orderB
            ? { weightKg: 2, volumeM3: 0, pieces: 1 }
            : null,
      },
      transport: {
        getByWaybillNo: async (_tenant: string, waybillNo: string) =>
          waybillNo === waybillA
            ? waybill(waybillA, orderA)
            : waybillNo === waybillB
              ? waybill(waybillB, orderB)
              : null,
      },
      outbound: {
        list: async () => [shipment(orderA, waybillA), shipment(orderB, waybillB)],
      },
      mdm: {
        getCustomer: async (_tenant: string, id: string) =>
          id === customerA || id === customerB
            ? { id, code: "C", name: "Customer", contactName: null, contactPhone: null, email: null, city: null, createdAt: "2026-01-01T00:00:00.000Z" }
            : null,
        getWarehouse: async (_tenant: string, id: string) =>
          id === warehouseId
            ? { id, code: "W", name: "Warehouse", city: "Shanghai", address: null, active: true, createdAt: "2026-01-01T00:00:00.000Z" }
            : null,
        getItem: async (_tenant: string, id: string) =>
          id === itemId
            ? { id, sku: "SKU", name: "Item", unit: "PCS", weightKg: 2, volumeM3: 0.5, batchTracked: false, expiryTracked: false }
            : null,
      },
    },
  });
}

beforeAll(async () => {
  if (!databaseReady) return;
  const card = await rates.createCard(tenantId, { name: "Contract", customerId: customerA });
  cardId = card.id;
  const route = await rates.createRule(tenantId, {
    rateCardId: card.id,
    name: "Shanghai to Beijing",
    basis: "WEIGHT",
    unitPrice: { amount: 1500, currency: "CNY" },
    minimumCharge: { amount: 5000, currency: "CNY" },
    originCity: "Shanghai",
    destinationCity: "Beijing",
  });
  routeRuleId = route.id;
  await rates.createRule(tenantId, {
    rateCardId: card.id,
    name: "Generic weight",
    basis: "WEIGHT",
    unitPrice: { amount: 1000, currency: "CNY" },
    minimumCharge: { amount: 0, currency: "CNY" },
    priority: -1,
  });
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from platform.outbox where tenant_id = $1", [tenantId]);
    await deleteBillingTenantRows(pool, "margin_daily", tenantId);
    await deleteBillingTenantRows(pool, "charge", tenantId);
    await deleteBillingTenantRows(pool, "rate_card", tenantId);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("POST /api/v1/charges/preview", () => {
  it("quotes an existing order without writing charges or events", async () => {
    const before = await counts();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/charges/preview",
      payload: { orderId: orderA },
    });
    expect(response.statusCode).toBe(200);
    const quote = response.json() as {
      rateCardId: string;
      rateRuleId: string;
      basis: string;
      billableQuantity: number;
      amount: { amount: number; currency: string };
    };
    expect(quote.rateCardId).toBe(cardId);
    expect(quote.rateRuleId).toBe(routeRuleId);
    expect(quote.basis).toBe("WEIGHT");
    expect(quote.billableQuantity).toBe(2);
    expect(quote.amount).toEqual({ amount: 5000, currency: "CNY" });
    expect(await counts()).toEqual(before);
  });

  it("returns the flat fallback when no rule matches", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/charges/preview",
      payload: { orderId: orderB },
    });
    expect(response.statusCode).toBe(200);
    const quote = response.json() as {
      rateCardId: string | null;
      rateRuleId: string | null;
      basis: string;
      amount: { amount: number; currency: string };
    };
    expect(quote.rateCardId).toBeNull();
    expect(quote.rateRuleId).toBeNull();
    expect(quote.basis).toBe("FLAT");
    expect(quote.amount).toEqual({ amount: 5000, currency: "CNY" });
  });

  it("quotes a draft order input using item metrics", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/charges/preview",
      payload: {
        customerId: customerA,
        warehouseId,
        lines: [{ itemId, quantity: 2 }],
      },
    });
    expect(response.statusCode).toBe(200);
    const quote = response.json() as {
      rateCardId: string;
      rateRuleId: string;
      basis: string;
      billableQuantity: number;
      amount: { amount: number; currency: string };
    };
    expect(quote.rateCardId).toBe(cardId);
    expect(quote.basis).toBe("WEIGHT");
    expect(quote.billableQuantity).toBe(4);
    expect(quote.amount).toEqual({ amount: 4000, currency: "CNY" });
  });

  it("returns 404 for an unknown order", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/charges/preview",
      payload: { orderId: randomUUID() },
    });
    expect(response.statusCode).toBe(404);
  });

  it("requires billing:write", async () => {
    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const response = await viewerApp.inject({
      method: "POST",
      url: "/api/v1/charges/preview",
      payload: { orderId: orderA },
    });
    expect(response.statusCode).toBe(403);
    await viewerApp.close();
  });
});

async function counts(): Promise<{ charges: number; margin: number; outbox: number }> {
  const [charges, margin, outbox] = await Promise.all([
    pool.query<{ count: number }>(
      `select count(*)::int as count from billing.charge where tenant_id = $1`,
      [tenantId],
    ),
    pool.query<{ count: number }>(
      `select count(*)::int as count from billing.margin_daily where tenant_id = $1`,
      [tenantId],
    ),
    pool.query<{ count: number }>(
      `select count(*)::int as count from platform.outbox where tenant_id = $1`,
      [tenantId],
    ),
  ]);
  return {
    charges: charges.rows[0]?.count ?? 0,
    margin: margin.rows[0]?.count ?? 0,
    outbox: outbox.rows[0]?.count ?? 0,
  };
}
