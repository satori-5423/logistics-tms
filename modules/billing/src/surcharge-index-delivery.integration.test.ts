import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AnyDomainEvent, DomainEventInput, ModuleContext, Waybill } from "@logistics/contracts";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { IndexRateService } from "./index-rate-service.ts";
import { billingModule } from "./module.ts";
import { SurchargeService, type SurchargeRule } from "./surcharge-service.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
const otherTenant = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
const orderA = randomUUID();
const waybillNoA = "WB-2026-000301";

let fixedRule: SurchargeRule;
let percentRule: SurchargeRule;
let indexedRule: SurchargeRule;
let missingRule: SurchargeRule;
let expiredRule: SurchargeRule;
let otherCustomerRule: SurchargeRule;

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
      `billing index surcharge tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();
const surcharges = new SurchargeService(pool);
const indexRates = new IndexRateService(pool);

function waybill(): Waybill {
  return {
    id: randomUUID(),
    tenantId,
    waybillNo: waybillNoA,
    orderId: orderA,
    customerId: customerA,
    carrierId: randomUUID(),
    carrierName: "Carrier A",
    status: "DELIVERED",
    originCity: "Shanghai",
    destinationCity: "Beijing",
    estimatedDelivery: null,
    createdAt: "2026-12-09T10:00:00.000Z",
  };
}

function deliveredEvent(): AnyDomainEvent {
  return {
    id: randomUUID(),
    name: "shipment.delivered",
    version: 1,
    tenantId,
    occurredAt: "2026-12-09T10:00:00.000Z",
    payload: { waybillNo: waybillNoA, orderId: orderA, customerId: customerA },
  } as AnyDomainEvent;
}

function makeContext(events: DomainEventInput[]): ModuleContext {
  const bus = {
    publish: async (_db: unknown, event: DomainEventInput) => {
      events.push(event);
    },
  };
  return {
    db: pool,
    events: bus,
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
      billing: new BillingService(pool, bus),
      orders: {
        getShipmentMetrics: async (_tenant: string, orderId: string) =>
          orderId === orderA ? { weightKg: 1, volumeM3: 0, pieces: 1 } : null,
        getOrderCustomer: async () => customerA,
      },
      transport: {
        getByWaybillNo: async (_tenant: string, waybillNo: string) =>
          waybillNo === waybillNoA ? waybill() : null,
      },
    },
  } as unknown as ModuleContext;
}

beforeAll(async () => {
  if (!databaseReady) return;
  await indexRates.create(tenantId, { name: "Fuel", period: "2026-11-01", percentBp: 800 });
  await indexRates.create(tenantId, { name: "Fuel", period: "2026-12-01", percentBp: 1000 });
  await indexRates.create(tenantId, { name: "Fuel", period: "2027-01-01", percentBp: 2000 });

  fixedRule = await surcharges.create(tenantId, {
    customerId: customerA,
    originCity: "Shanghai",
    destinationCity: "Beijing",
    kind: "FIXED",
    amount: { amount: 1000, currency: "CNY" },
    validFrom: "2026-12-01",
    validTo: "2026-12-31",
    note: "Fixed fee",
  });
  percentRule = await surcharges.create(tenantId, {
    customerId: customerA,
    originCity: "Shanghai",
    destinationCity: "Beijing",
    kind: "PERCENT",
    percentBp: 1250,
    validFrom: "2026-12-01",
    validTo: "2026-12-31",
    note: "Percent fee",
  });
  indexedRule = await surcharges.create(tenantId, {
    customerId: customerA,
    originCity: "Shanghai",
    destinationCity: "Beijing",
    kind: "PERCENT",
    indexName: "Fuel",
    validFrom: "2026-01-01",
    validTo: "2026-12-31",
    note: "Fuel index",
  });
  missingRule = await surcharges.create(tenantId, {
    customerId: customerA,
    originCity: "Shanghai",
    destinationCity: "Beijing",
    kind: "PERCENT",
    indexName: "Missing",
    validFrom: "2026-12-01",
    validTo: "2026-12-31",
    note: "Missing index",
  });
  expiredRule = await surcharges.create(tenantId, {
    customerId: customerA,
    originCity: "Shanghai",
    destinationCity: "Beijing",
    kind: "FIXED",
    amount: { amount: 700, currency: "CNY" },
    validTo: "2026-12-01",
    note: "Expired fee",
  });
  otherCustomerRule = await surcharges.create(tenantId, {
    customerId: customerB,
    originCity: "Shanghai",
    destinationCity: "Beijing",
    kind: "PERCENT",
    percentBp: 9999,
    note: "Other customer",
  });
});

afterEach(async () => {
  if (!databaseReady) return;
  await pool.query("delete from billing.margin_daily where tenant_id = $1", [tenantId]);
  await pool.query("delete from billing.charge where tenant_id = $1", [tenantId]);
});

afterAll(async () => {
  if (databaseReady) {
    await pool.query("delete from billing.surcharge_rule where tenant_id = any($1)", [
      [tenantId, otherTenant],
    ]);
    await pool.query("delete from billing.index_rate where tenant_id = any($1)", [
      [tenantId, otherTenant],
    ]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("indexed and percent surcharges", () => {
  it("applies fixed, percent and indexed rules and skips missing indexes", async () => {
    const events: DomainEventInput[] = [];
    const ctx = makeContext(events);
    const handler = billingModule.createEventHandlers!(ctx)["shipment.delivered"]!;
    const event = deliveredEvent();

    await handler(event, ctx);
    await handler(event, ctx);

    const { rows } = await pool.query<{
      charge_key: string;
      description: string;
      amount: number;
      currency: string;
    }>(
      `select charge_key, description, amount, currency
         from billing.charge where tenant_id = $1 and order_id = $2
        order by charge_key`,
      [tenantId, orderA],
    );
    expect(rows).toHaveLength(4);
    const byKey = new Map(rows.map((row) => [row.charge_key, row]));

    expect(byKey.get("FREIGHT")).toMatchObject({ amount: 5000, currency: "CNY" });
    expect(byKey.get(`SURCHARGE:${fixedRule.id}`)).toMatchObject({
      amount: 1000,
      currency: "CNY",
      description: "Surcharge: Fixed fee",
    });
    expect(byKey.get(`SURCHARGE:${percentRule.id}`)).toMatchObject({
      amount: 625,
      currency: "CNY",
      description: "Surcharge: Percent fee",
    });
    expect(byKey.get(`SURCHARGE:${indexedRule.id}`)).toMatchObject({
      amount: 500,
      currency: "CNY",
      description: "Surcharge: Fuel index",
    });
    expect(byKey.has(`SURCHARGE:${missingRule.id}`)).toBe(false);
    expect(byKey.has(`SURCHARGE:${expiredRule.id}`)).toBe(false);
    expect(byKey.has(`SURCHARGE:${otherCustomerRule.id}`)).toBe(false);

    expect(events).toHaveLength(4);
    expect(events.map((entry) => entry.payload)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ orderId: orderA, amount: 625, currency: "CNY" }),
        expect.objectContaining({ orderId: orderA, amount: 500, currency: "CNY" }),
      ]),
    );
  });

  it("picks the latest index period on or before delivery", async () => {
    const events: DomainEventInput[] = [];
    const ctx = makeContext(events);
    const handler = billingModule.createEventHandlers!(ctx)["shipment.delivered"]!;

    await handler(
      {
        ...deliveredEvent(),
        occurredAt: "2026-11-20T10:00:00.000Z",
      } as AnyDomainEvent,
      ctx,
    );

    const { rows } = await pool.query<{ amount: number }>(
      `select amount from billing.charge
        where tenant_id = $1 and order_id = $2 and charge_key = $3`,
      [tenantId, orderA, `SURCHARGE:${indexedRule.id}`],
    );
    expect(rows).toEqual([{ amount: 400 }]);
  });
});
