import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenants: string[] = [];

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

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
      `billing margin route tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await pool.query("delete from billing.margin_daily where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.carrier_cost where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("billing carrier cost and margin routes", () => {
  let app: FastifyInstance;
  const tenantId = newTenant();
  const customerId = randomUUID();
  const carrierId = randomUUID();

  const staff: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "finance",
    roles: ["finance"],
    permissions: ["billing:read", "billing:write"],
  };

  const readonly: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "viewer",
    roles: ["staff"],
    permissions: ["billing:read"],
  };

  const noPermissions: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "staff",
    roles: ["staff"],
    permissions: [],
  };

  async function buildApp(principal: Principal): Promise<void> {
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
      clock: { now: () => new Date("2026-03-20T10:00:00.000Z") },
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

    registerBillingRoutes(app, ctx);
    await app.ready();
  }

  async function insertCharge(amount: number, orderId = randomUUID()): Promise<{ orderId: string; waybillNo: string }> {
    const waybillNo = `WB-${randomUUID()}`;
    await pool.query(
      `insert into billing.charge
         (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency,
          origin_city, destination_city, carrier_id, carrier_name, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, 'CNY', $8, $9, $10, $11, $12)`,
      [
        randomUUID(),
        tenantId,
        customerId,
        orderId,
        waybillNo,
        "Freight charge",
        amount,
        "Shanghai",
        "Beijing",
        carrierId,
        "Carrier A",
        "2026-03-10T12:00:00.000Z",
      ],
    );
    return { orderId, waybillNo };
  }

  afterEach(async () => {
    await app.close();
    await pool.query(`delete from billing.margin_daily where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from billing.carrier_cost where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from billing.charge where tenant_id = $1`, [tenantId]);
  });

  it("records a carrier cost and reports revenue, cost and margin", async () => {
    await buildApp(staff);
    const charge = await insertCharge(3000);

    const rebuild = await app.inject({ method: "POST", url: "/api/v1/margins/rebuild" });
    expect(rebuild.statusCode).toBe(200);
    expect((rebuild.json() as { rebuilt: number }).rebuilt).toBeGreaterThan(0);

    const cost = await app.inject({
      method: "POST",
      url: "/api/v1/carrier-costs",
      payload: {
        orderId: charge.orderId,
        amount: { amount: 1200, currency: "CNY" },
        incurredOn: "2026-03-15",
        description: "Carrier invoice",
      },
    });
    expect(cost.statusCode).toBe(201);
    const costBody = cost.json() as {
      customerId: string;
      originCity: string;
      destinationCity: string;
      carrierName: string;
    };
    expect(costBody.customerId).toBe(customerId);
    expect(costBody.originCity).toBe("Shanghai");
    expect(costBody.destinationCity).toBe("Beijing");
    expect(costBody.carrierName).toBe("Carrier A");

    const costs = await app.inject({ method: "GET", url: "/api/v1/carrier-costs" });
    expect(costs.statusCode).toBe(200);
    expect((costs.json() as { items: unknown[] }).items).toHaveLength(1);

    const report = await app.inject({
      method: "GET",
      url: "/api/v1/margins?periodStart=2026-03-01&periodEnd=2026-03-31",
    });
    expect(report.statusCode).toBe(200);
    const body = report.json() as {
      rows: Array<{ marginRate: number }>;
      totals: { revenue: { amount: number }; cost: { amount: number }; margin: { amount: number } };
    };
    expect(body.totals.revenue.amount).toBe(3000);
    expect(body.totals.cost.amount).toBe(1200);
    expect(body.totals.margin.amount).toBe(1800);
    expect(body.rows[0]?.marginRate).toBe(0.6);
  });

  it("filters the margin report by customer, route and currency", async () => {
    await buildApp(staff);
    await insertCharge(1000);
    await app.inject({ method: "POST", url: "/api/v1/margins/rebuild" });

    const filtered = await app.inject({
      method: "GET",
      url: `/api/v1/margins?periodStart=2026-03-01&periodEnd=2026-03-31&customerId=${customerId}&originCity=Shanghai&destinationCity=Beijing`,
    });
    expect(filtered.statusCode).toBe(200);
    const body = filtered.json() as { rows: unknown[]; totals: { revenue: { amount: number } } };
    expect(body.rows).toHaveLength(1);
    expect(body.totals.revenue.amount).toBe(1000);

    const usd = await app.inject({
      method: "GET",
      url: "/api/v1/margins?periodStart=2026-03-01&periodEnd=2026-03-31&currency=USD",
    });
    expect(usd.statusCode).toBe(200);
    expect((usd.json() as { rows: unknown[] }).rows).toHaveLength(0);
  });

  it("rejects callers without billing permissions", async () => {
    await buildApp(noPermissions);
    expect((await app.inject({ method: "GET", url: "/api/v1/margins?periodStart=2026-03-01&periodEnd=2026-03-31" })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/v1/carrier-costs" })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/v1/margins/rebuild" })).statusCode).toBe(403);

    await app.close();
    await buildApp(readonly);
    expect((await app.inject({ method: "GET", url: "/api/v1/margins?periodStart=2026-03-01&periodEnd=2026-03-31" })).statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/carrier-costs",
          payload: { orderId: randomUUID(), amount: { amount: 10, currency: "CNY" }, incurredOn: "2026-03-15" },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("validates cost input, matching charge and period", async () => {
    await buildApp(staff);
    const missingShipment = await app.inject({
      method: "POST",
      url: "/api/v1/carrier-costs",
      payload: { amount: { amount: 100, currency: "CNY" }, incurredOn: "2026-03-15" },
    });
    expect(missingShipment.statusCode).toBe(400);

    const charge = await insertCharge(1000);
    const mismatch = await app.inject({
      method: "POST",
      url: "/api/v1/carrier-costs",
      payload: { orderId: charge.orderId, amount: { amount: 100, currency: "USD" }, incurredOn: "2026-03-15" },
    });
    expect(mismatch.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/carrier-costs",
      payload: { orderId: randomUUID(), amount: { amount: 100, currency: "CNY" }, incurredOn: "2026-03-15" },
    });
    expect(unknown.statusCode).toBe(422);

    const badPeriod = await app.inject({
      method: "GET",
      url: "/api/v1/margins?periodStart=2026-04-01&periodEnd=2026-03-01",
    });
    expect(badPeriod.statusCode).toBe(400);
  });
});
