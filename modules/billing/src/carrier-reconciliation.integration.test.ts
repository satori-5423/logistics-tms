import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
const customerId = randomUUID();
const carrierA = randomUUID();
const carrierB = randomUUID();
let app: FastifyInstance;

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
  permissions: [],
};

async function prepareDatabase(): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      await client.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    return true;
  } catch (error) {
    console.warn(
      `billing reconciliation tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();

function makeApp(principal: Principal): FastifyInstance {
  const instance = Fastify();
  instance.decorateRequest("principal", null);
  instance.addHook("onRequest", async (request) => {
    request.principal = principal;
  });
  instance.setErrorHandler((rawError, _request, reply) => {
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
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

async function insertCharge(input: {
  orderId: string;
  waybillNo: string;
  carrierId: string;
  carrierName: string;
  amount: number;
  currency?: string;
  chargeKey?: string;
  createdAt: string;
}): Promise<void> {
  await pool.query(
    `insert into billing.charge
       (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency,
        charge_key, origin_city, destination_city, carrier_id, carrier_name, created_at)
     values ($1, $2, $3, $4, $5, 'Freight', $6, $7, $8, 'Shanghai', 'Beijing', $9, $10, $11)`,
    [
      randomUUID(),
      tenantId,
      customerId,
      input.orderId,
      input.waybillNo,
      input.amount,
      input.currency ?? "CNY",
      input.chargeKey ?? "FREIGHT",
      input.carrierId,
      input.carrierName,
      input.createdAt,
    ],
  );
}

async function insertCost(input: {
  orderId: string;
  waybillNo: string;
  carrierId: string;
  carrierName: string;
  amount: number;
  currency?: string;
  incurredOn: string;
}): Promise<void> {
  await pool.query(
    `insert into billing.carrier_cost
       (id, tenant_id, order_id, waybill_no, carrier_id, carrier_name, customer_id,
        origin_city, destination_city, amount, currency, incurred_on)
     values ($1, $2, $3, $4, $5, $6, $7, 'Shanghai', 'Beijing', $8, $9, $10)`,
    [
      randomUUID(),
      tenantId,
      input.orderId,
      input.waybillNo,
      input.carrierId,
      input.carrierName,
      customerId,
      input.amount,
      input.currency ?? "CNY",
      input.incurredOn,
    ],
  );
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();

  const orderA = randomUUID();
  const orderB = randomUUID();
  const orderC = randomUUID();
  const orderD = randomUUID();
  const orderE = randomUUID();

  await insertCharge({
    orderId: orderA,
    waybillNo: "WB-A",
    carrierId: carrierA,
    carrierName: "Carrier A",
    amount: 600,
    chargeKey: "FREIGHT",
    createdAt: "2026-12-05T12:00:00.000Z",
  });
  await insertCharge({
    orderId: orderA,
    waybillNo: "WB-A",
    carrierId: carrierA,
    carrierName: "Carrier A",
    amount: 400,
    chargeKey: "SURCHARGE:test",
    createdAt: "2026-12-05T12:00:00.000Z",
  });
  await insertCost({
    orderId: orderA,
    waybillNo: "WB-A",
    carrierId: carrierA,
    carrierName: "Carrier A",
    amount: 500,
    incurredOn: "2026-12-06",
  });
  await insertCost({
    orderId: orderA,
    waybillNo: "WB-A",
    carrierId: carrierA,
    carrierName: "Carrier A",
    amount: 300,
    incurredOn: "2026-12-06",
  });

  await insertCharge({
    orderId: orderB,
    waybillNo: "WB-B",
    carrierId: carrierA,
    carrierName: "Carrier A",
    amount: 2000,
    createdAt: "2026-12-07T12:00:00.000Z",
  });
  await insertCost({
    orderId: orderC,
    waybillNo: "WB-C",
    carrierId: carrierB,
    carrierName: "Carrier B",
    amount: 500,
    incurredOn: "2026-12-08",
  });
  await insertCharge({
    orderId: orderD,
    waybillNo: "WB-D",
    carrierId: carrierB,
    carrierName: "Carrier B",
    amount: 100,
    currency: "USD",
    createdAt: "2026-12-09T12:00:00.000Z",
  });
  await insertCost({
    orderId: orderD,
    waybillNo: "WB-D",
    carrierId: carrierB,
    carrierName: "Carrier B",
    amount: 80,
    currency: "USD",
    incurredOn: "2026-12-09",
  });
  await insertCharge({
    orderId: orderE,
    waybillNo: "WB-E",
    carrierId: carrierA,
    carrierName: "Carrier A",
    amount: 700,
    createdAt: "2026-11-15T12:00:00.000Z",
  });
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.carrier_cost where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.charge where tenant_id = $1", [tenantId]);
  }
  await pool.end();
});

interface ReconciliationRow {
  waybillNo: string;
  currency: string;
  revenue: number;
  cost: number;
  difference: number;
  hasRevenue: boolean;
  hasCost: boolean;
  carrierId: string | null;
}

interface ReconciliationReport {
  rows: ReconciliationRow[];
  totals: Array<{ currency: string; revenue: number; cost: number; difference: number }>;
}

describe.skipIf(!databaseReady)("GET /api/v1/billing/carrier-reconciliation", () => {
  it("aggregates revenue and cost by waybill and currency with totals", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/billing/carrier-reconciliation?from=2026-12-01&to=2026-12-31",
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as ReconciliationReport;
    const byWaybill = new Map(body.rows.map((row) => [`${row.waybillNo}:${row.currency}`, row]));

    expect(byWaybill.get("WB-A:CNY")).toMatchObject({
      revenue: 1000,
      cost: 800,
      difference: 200,
      hasRevenue: true,
      hasCost: true,
    });
    expect(byWaybill.get("WB-B:CNY")).toMatchObject({
      revenue: 2000,
      cost: 0,
      difference: 2000,
      hasCost: false,
    });
    expect(byWaybill.get("WB-C:CNY")).toMatchObject({
      revenue: 0,
      cost: 500,
      difference: -500,
      hasRevenue: false,
    });
    expect(byWaybill.get("WB-D:USD")).toMatchObject({ revenue: 100, cost: 80, difference: 20 });
    expect(byWaybill.has("WB-E:CNY")).toBe(false);

    expect(body.totals).toEqual([
      { currency: "CNY", revenue: 3000, cost: 1300, difference: 1700 },
      { currency: "USD", revenue: 100, cost: 80, difference: 20 },
    ]);
  });

  it("filters by carrier and date", async () => {
    const carrier = await app.inject({
      method: "GET",
      url: `/api/v1/billing/carrier-reconciliation?from=2026-12-01&to=2026-12-31&carrierId=${carrierA}`,
    });
    const carrierBody = carrier.json() as ReconciliationReport;
    expect(carrierBody.rows.map((row) => row.waybillNo).sort()).toEqual(["WB-A", "WB-B"]);
    expect(carrierBody.totals).toEqual([
      { currency: "CNY", revenue: 3000, cost: 800, difference: 2200 },
    ]);

    const dates = await app.inject({
      method: "GET",
      url: "/api/v1/billing/carrier-reconciliation?from=2026-12-08&to=2026-12-31",
    });
    const dateBody = dates.json() as ReconciliationReport;
    expect(dateBody.rows.map((row) => row.waybillNo).sort()).toEqual(["WB-C", "WB-D"]);
  });

  it("validates the date range and requires billing:read", async () => {
    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/billing/carrier-reconciliation?from=2026-12-31&to=2026-12-01",
    });
    expect(invalid.statusCode).toBe(400);

    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const forbidden = await viewerApp.inject({
      method: "GET",
      url: "/api/v1/billing/carrier-reconciliation",
    });
    expect(forbidden.statusCode).toBe(403);
    await viewerApp.close();
  });
});
