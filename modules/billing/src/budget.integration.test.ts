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
      `billing budget tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    clock: { now: () => new Date("2026-12-11T10:00:00.000Z") },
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
  amount: number;
  currency: string;
  createdAt: string;
}): Promise<void> {
  await pool.query(
    `insert into billing.charge
       (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency, created_at)
     values ($1, $2, $3, $4, $5, 'Freight', $6, $7, $8)`,
    [
      randomUUID(),
      tenantId,
      customerId,
      randomUUID(),
      `WB-${randomUUID()}`,
      input.amount,
      input.currency,
      input.createdAt,
    ],
  );
}

async function insertCost(input: {
  amount: number;
  currency: string;
  incurredOn: string;
}): Promise<void> {
  await pool.query(
    `insert into billing.carrier_cost
       (id, tenant_id, order_id, waybill_no, customer_id, amount, currency, incurred_on)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      randomUUID(),
      tenantId,
      randomUUID(),
      `WB-${randomUUID()}`,
      customerId,
      input.amount,
      input.currency,
      input.incurredOn,
    ],
  );
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.budget where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.carrier_cost where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.charge where tenant_id = $1", [tenantId]);
  }
  await pool.end();
});

interface BudgetResponse {
  id: string;
  periodFrom: string;
  periodTo: string;
  currency: string;
  amount: number;
  note: string | null;
}

interface VarianceResponse {
  from: string | null;
  to: string | null;
  rows: Array<{
    currency: string;
    budget: number;
    revenue: number;
    cost: number;
    difference: number;
    utilization: number | null;
  }>;
}

describe.skipIf(!databaseReady)("billing budgets", () => {
  it("creates, lists, updates and deletes budgets", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/budgets",
      payload: {
        periodFrom: "2026-12-01",
        periodTo: "2026-12-31",
        currency: "cny",
        amount: 10000,
        note: "December cost budget",
      },
    });
    expect(created.statusCode).toBe(201);
    const budget = created.json() as BudgetResponse;
    expect(budget.currency).toBe("CNY");
    expect(budget.amount).toBe(10000);

    const list = await app.inject({ method: "GET", url: "/api/v1/billing/budgets" });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: BudgetResponse[] }).items).toHaveLength(1);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/budgets",
      payload: {
        periodFrom: "2026-12-01",
        periodTo: "2026-12-31",
        currency: "CNY",
        amount: 20000,
      },
    });
    expect(duplicate.statusCode).toBe(409);

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/budgets/${budget.id}`,
      payload: { amount: 12000, note: null },
    });
    expect(updated.statusCode).toBe(200);
    expect((updated.json() as BudgetResponse).amount).toBe(12000);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/billing/budgets/${budget.id}`,
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ ok: true });

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/billing/budgets/${budget.id}`,
    });
    expect(missing.statusCode).toBe(404);
  });

  it("validates budget input and permissions", async () => {
    const badPeriod = await app.inject({
      method: "POST",
      url: "/api/v1/billing/budgets",
      payload: {
        periodFrom: "2026-12-31",
        periodTo: "2026-12-01",
        currency: "CNY",
        amount: 1000,
      },
    });
    expect(badPeriod.statusCode).toBe(400);

    const negative = await app.inject({
      method: "POST",
      url: "/api/v1/billing/budgets",
      payload: {
        periodFrom: "2026-12-01",
        periodTo: "2026-12-31",
        currency: "CNY",
        amount: -1,
      },
    });
    expect(negative.statusCode).toBe(400);

    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const forbidden = await viewerApp.inject({
      method: "POST",
      url: "/api/v1/billing/budgets",
      payload: {
        periodFrom: "2026-12-01",
        periodTo: "2026-12-31",
        currency: "CNY",
        amount: 1000,
      },
    });
    expect(forbidden.statusCode).toBe(403);
    await viewerApp.close();
  });

  it("summarizes budget, revenue, cost and utilization per currency", async () => {
    for (const payload of [
      { periodFrom: "2026-12-01", periodTo: "2026-12-31", currency: "CNY", amount: 10000 },
      { periodFrom: "2026-12-01", periodTo: "2026-12-31", currency: "USD", amount: 5000 },
      { periodFrom: "2026-12-01", periodTo: "2026-12-31", currency: "CAD", amount: 300 },
      { periodFrom: "2026-11-01", periodTo: "2026-11-30", currency: "CNY", amount: 2000 },
    ]) {
      const response = await app.inject({ method: "POST", url: "/api/v1/billing/budgets", payload });
      expect(response.statusCode).toBe(201);
    }

    await insertCharge({ amount: 4000, currency: "CNY", createdAt: "2026-12-10T12:00:00.000Z" });
    await insertCharge({ amount: 1000, currency: "USD", createdAt: "2026-12-11T12:00:00.000Z" });
    await insertCharge({ amount: 500, currency: "GBP", createdAt: "2026-12-12T12:00:00.000Z" });
    await insertCharge({ amount: 9999, currency: "CNY", createdAt: "2026-11-15T12:00:00.000Z" });
    await insertCost({ amount: 6000, currency: "CNY", incurredOn: "2026-12-10" });
    await insertCost({ amount: 2000, currency: "USD", incurredOn: "2026-12-11" });
    await insertCost({ amount: 200, currency: "GBP", incurredOn: "2026-12-12" });
    await insertCost({ amount: 9999, currency: "CNY", incurredOn: "2026-11-15" });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/billing/budget-vs-actual?from=2026-12-01&to=2026-12-31",
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as VarianceResponse;
    expect(body.rows).toEqual([
      { currency: "CAD", budget: 300, revenue: 0, cost: 0, difference: 300, utilization: 0 },
      { currency: "CNY", budget: 10000, revenue: 4000, cost: 6000, difference: 4000, utilization: 0.6 },
      { currency: "GBP", budget: 0, revenue: 500, cost: 200, difference: -200, utilization: null },
      { currency: "USD", budget: 5000, revenue: 1000, cost: 2000, difference: 3000, utilization: 0.4 },
    ]);
  });

  it("returns an empty summary and validates its date range", async () => {
    await pool.query("delete from billing.budget where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.carrier_cost where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.charge where tenant_id = $1", [tenantId]);

    const empty = await app.inject({
      method: "GET",
      url: "/api/v1/billing/budget-vs-actual",
    });
    expect(empty.statusCode).toBe(200);
    expect((empty.json() as VarianceResponse).rows).toEqual([]);

    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/billing/budget-vs-actual?from=2026-12-31&to=2026-12-01",
    });
    expect(invalid.statusCode).toBe(400);
  });
});
