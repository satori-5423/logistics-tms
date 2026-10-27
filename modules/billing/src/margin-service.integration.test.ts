import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Money } from "@logistics/contracts";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { CarrierCostService, MarginService } from "./margin-service.ts";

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

function money(amount: number, currency = "CNY"): Money {
  return { amount, currency };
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
      `billing margin integration tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();
const billing = new BillingService(pool, { publish: async () => undefined });
const costs = new CarrierCostService(pool);
const margin = new MarginService(pool);

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await pool.query("delete from billing.margin_daily where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.carrier_cost where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

interface ChargeSeed {
  tenantId: string;
  customerId: string;
  amount: number;
  createdAt: string;
  currency?: string;
  originCity?: string | null;
  destinationCity?: string | null;
  carrierId?: string | null;
  carrierName?: string | null;
  waybillNo?: string;
  orderId?: string;
}

async function insertCharge(seed: ChargeSeed): Promise<{ orderId: string; waybillNo: string }> {
  const orderId = seed.orderId ?? randomUUID();
  const waybillNo = seed.waybillNo ?? `WB-${randomUUID()}`;
  await pool.query(
    `insert into billing.charge
       (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency,
        origin_city, destination_city, carrier_id, carrier_name, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      randomUUID(),
      seed.tenantId,
      seed.customerId,
      orderId,
      waybillNo,
      "Freight charge",
      seed.amount,
      seed.currency ?? "CNY",
      seed.originCity ?? null,
      seed.destinationCity ?? null,
      seed.carrierId ?? null,
      seed.carrierName ?? null,
      seed.createdAt,
    ],
  );
  return { orderId, waybillNo };
}

describe.skipIf(!databaseReady)("carrier costs and margin", () => {
  it("aggregates revenue by customer and route from the rebuild path", async () => {
    const tenantId = newTenant();
    const customerA = randomUUID();
    const customerB = randomUUID();

    await insertCharge({
      tenantId,
      customerId: customerA,
      amount: 1000,
      createdAt: "2026-03-10T12:00:00.000Z",
      originCity: "Shanghai",
      destinationCity: "Beijing",
    });
    await insertCharge({
      tenantId,
      customerId: customerA,
      amount: 2500,
      createdAt: "2026-03-11T12:00:00.000Z",
      originCity: "Shanghai",
      destinationCity: "Beijing",
    });
    await insertCharge({
      tenantId,
      customerId: customerA,
      amount: 500,
      createdAt: "2026-03-12T12:00:00.000Z",
      originCity: "Shanghai",
      destinationCity: "Guangzhou",
    });
    await insertCharge({
      tenantId,
      customerId: customerB,
      amount: 700,
      createdAt: "2026-03-13T12:00:00.000Z",
      originCity: "Shanghai",
      destinationCity: "Beijing",
    });

    const rows = await margin.rebuild(tenantId);
    expect(rows).toBe(4);

    const report = await margin.report(tenantId, {
      periodStart: "2026-03-01",
      periodEnd: "2026-03-31",
    });
    expect(report.rows).toHaveLength(3);
    expect(report.totals.revenue).toEqual(money(4700));
    expect(report.totals.cost).toEqual(money(0));
    expect(report.totals.margin).toEqual(money(4700));
    expect(report.totals.marginRate).toBe(1);

    const filtered = await margin.report(tenantId, {
      periodStart: "2026-03-01",
      periodEnd: "2026-03-31",
      customerId: customerA,
      originCity: "Shanghai",
      destinationCity: "Beijing",
    });
    expect(filtered.rows).toHaveLength(1);
    expect(filtered.rows[0]?.customerId).toBe(customerA);
    expect(filtered.rows[0]?.revenue).toEqual(money(3500));
    expect(filtered.rows[0]?.chargeCount).toBe(2);
  });

  it("records carrier costs against a charge and reports gross margin", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const carrierId = randomUUID();
    const charge = await insertCharge({
      tenantId,
      customerId,
      amount: 3000,
      createdAt: "2026-03-10T12:00:00.000Z",
      originCity: "Shanghai",
      destinationCity: "Beijing",
      carrierId,
      carrierName: "Carrier A",
    });
    await margin.rebuild(tenantId);

    const cost = await costs.create(tenantId, {
      orderId: charge.orderId,
      amount: money(1200),
      incurredOn: "2026-03-15",
      description: "Carrier invoice 001",
    });
    expect(cost.customerId).toBe(customerId);
    expect(cost.originCity).toBe("Shanghai");
    expect(cost.destinationCity).toBe("Beijing");
    expect(cost.carrierId).toBe(carrierId);
    expect(cost.carrierName).toBe("Carrier A");

    await costs.create(tenantId, {
      waybillNo: charge.waybillNo,
      amount: money(300),
      incurredOn: "2026-03-16",
    });

    const report = await margin.report(tenantId, {
      periodStart: "2026-03-01",
      periodEnd: "2026-03-31",
    });
    expect(report.totals.revenue).toEqual(money(3000));
    expect(report.totals.cost).toEqual(money(1500));
    expect(report.totals.margin).toEqual(money(1500));
    expect(report.totals.marginRate).toBe(0.5);

    const listed = await costs.list(tenantId, { customerId });
    expect(listed).toHaveLength(2);
    expect(listed.map((entry) => entry.amount.amount).sort((a, b) => a - b)).toEqual([300, 1200]);
  });

  it("rejects costs without a matching charge or with a different currency", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const charge = await insertCharge({
      tenantId,
      customerId,
      amount: 1000,
      createdAt: "2026-03-10T12:00:00.000Z",
      originCity: "Shanghai",
    });

    await expect(
      costs.create(tenantId, {
        waybillNo: "WB-MISSING",
        amount: money(100),
        incurredOn: "2026-03-15",
      }),
    ).rejects.toMatchObject({ code: "UNPROCESSABLE" });

    await expect(
      costs.create(tenantId, {
        orderId: charge.orderId,
        amount: money(100, "USD"),
        incurredOn: "2026-03-15",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    await expect(
      costs.create(tenantId, {
        amount: money(100),
        incurredOn: "2026-03-15",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("keeps the read model consistent when rebuild runs repeatedly", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const charge = await insertCharge({
      tenantId,
      customerId,
      amount: 2000,
      createdAt: "2026-04-10T12:00:00.000Z",
      originCity: "Shanghai",
      destinationCity: "Beijing",
    });
    await margin.rebuild(tenantId);
    await costs.create(tenantId, {
      orderId: charge.orderId,
      amount: money(800),
      incurredOn: "2026-04-12",
    });

    await margin.rebuild(tenantId);
    await margin.rebuild(tenantId);

    const report = await margin.report(tenantId, {
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
    });
    expect(report.totals.revenue).toEqual(money(2000));
    expect(report.totals.cost).toEqual(money(800));
    expect(report.totals.margin).toEqual(money(1200));
  });

  it("updates revenue from the normal charge path without double counting replays", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const orderId = randomUUID();
    const input = {
      tenantId,
      customerId,
      orderId,
      waybillNo: "WB-2026-999001",
      description: "Freight charge",
      amount: money(500),
      originCity: "Shenzhen",
      destinationCity: "Hangzhou",
      carrierId: randomUUID(),
      carrierName: "Carrier B",
    };

    await billing.createCharge(input);
    await billing.createCharge(input);

    const report = await margin.report(tenantId, {
      periodStart: "2000-01-01",
      periodEnd: "2100-01-01",
    });
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]?.revenue).toEqual(money(500));
    expect(report.rows[0]?.chargeCount).toBe(1);
    expect(report.rows[0]?.originCity).toBe("Shenzhen");
  });

  it("reports by currency and ignores charges outside the period", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    await insertCharge({
      tenantId,
      customerId,
      amount: 1000,
      createdAt: "2026-05-10T12:00:00.000Z",
    });
    await insertCharge({
      tenantId,
      customerId,
      amount: 2000,
      currency: "USD",
      createdAt: "2026-05-10T12:00:00.000Z",
    });
    await insertCharge({
      tenantId,
      customerId,
      amount: 3000,
      createdAt: "2026-06-10T12:00:00.000Z",
    });
    await margin.rebuild(tenantId);

    const cny = await margin.report(tenantId, {
      periodStart: "2026-05-01",
      periodEnd: "2026-05-31",
    });
    expect(cny.totals.revenue).toEqual(money(1000));
    expect(cny.rows).toHaveLength(1);

    const usd = await margin.report(tenantId, {
      periodStart: "2026-05-01",
      periodEnd: "2026-05-31",
      currency: "USD",
    });
    expect(usd.totals.revenue).toEqual(money(2000, "USD"));
  });
});
