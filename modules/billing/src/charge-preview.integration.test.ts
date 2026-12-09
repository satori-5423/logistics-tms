import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal, Shipment, Waybill } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const platformMigrationsDir = fileURLToPath(new URL("../../platform/db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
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

async function prepareDatabase(): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    for (const dir of [migrationsDir, platformMigrationsDir]) {
      for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) {
        await client.query(readFileSync(join(dir, file), "utf8"));
      }
    }
    return true;
  } catch (error) {
    console.warn(
      `billing preview tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();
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

  const ctx = {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-09T10:00:00.000Z") },
    config: {
      nodeEnv: "test",
      apiPort: 0,
      databaseUrl: connectionString,
      jwtSecret: "test",
      defaultTenantId: tenantId,
      defaultTenantSlug: "test",
      corsOrigins: [],
      publicTrackingEnabled: true,
    },
    ports: {
      billing: new BillingService(pool, { publish: async () => undefined }),
      reference: { next: async () => 1 },
      audit: { record: async () => undefined },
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
  } as unknown as ModuleContext;

  registerBillingRoutes(app, ctx);
  return app;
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
    await pool.query("delete from billing.margin_daily where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.charge where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.rate_card where tenant_id = $1", [tenantId]);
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
