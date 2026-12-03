import { randomUUID } from "node:crypto";
import type { Principal } from "@logistics/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createBillingTestApp, createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

const pool = createTestPool();
const tenants: string[] = [];

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

const databaseReady = await prepareBillingDatabase(pool);

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await deleteBillingTenantRows(pool, "margin_daily", tenants);
    await deleteBillingTenantRows(pool, "carrier_cost", tenants);
    await deleteBillingTenantRows(pool, "charge", tenants);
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
    app = createBillingTestApp(pool, principal, {
      tenantId,
      clock: () => new Date("2026-03-20T10:00:00.000Z"),
    });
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
    await deleteBillingTenantRows(pool, "margin_daily", tenantId);
    await deleteBillingTenantRows(pool, "carrier_cost", tenantId);
    await deleteBillingTenantRows(pool, "charge", tenantId);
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
