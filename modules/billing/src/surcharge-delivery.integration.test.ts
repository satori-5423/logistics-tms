import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AnyDomainEvent, DomainEventInput, ModuleContext, Waybill } from "@logistics/contracts";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { billingModule } from "./module.ts";
import { SurchargeService, type SurchargeRule } from "./surcharge-service.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
const otherTenant = randomUUID();
const emptyTenant = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
const orderA = randomUUID();
const orderB = randomUUID();

let fuelRule: SurchargeRule;
let remoteRule: SurchargeRule;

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
      `billing surcharge delivery tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();
const surcharges = new SurchargeService(pool);

function waybill(waybillNo: string, orderId: string, customerId: string): Waybill {
  return {
    id: randomUUID(),
    tenantId,
    waybillNo,
    orderId,
    customerId,
    carrierId: randomUUID(),
    carrierName: "Carrier A",
    status: "DELIVERED",
    originCity: "Shanghai",
    destinationCity: "Beijing",
    estimatedDelivery: null,
    createdAt: "2026-12-09T10:00:00.000Z",
  };
}

function deliveredEvent(input: {
  tenantId: string;
  orderId: string;
  customerId: string;
  waybillNo: string;
}): AnyDomainEvent {
  return {
    id: randomUUID(),
    name: "shipment.delivered",
    version: 1,
    tenantId: input.tenantId,
    occurredAt: "2026-12-09T10:00:00.000Z",
    payload: {
      waybillNo: input.waybillNo,
      orderId: input.orderId,
      customerId: input.customerId,
    },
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
          orderId === orderA || orderId === orderB
            ? { weightKg: 1, volumeM3: 0, pieces: 1 }
            : null,
        getOrderCustomer: async () => customerA,
      },
      transport: {
        getByWaybillNo: async (_tenant: string, waybillNo: string) =>
          waybillNo === "WB-2026-000201"
            ? waybill(waybillNo, orderA, customerA)
            : waybillNo === "WB-2026-000202"
              ? waybill(waybillNo, orderB, customerB)
              : null,
      },
    },
  } as unknown as ModuleContext;
}

beforeAll(async () => {
  if (!databaseReady) return;
  fuelRule = await surcharges.create(tenantId, {
    customerId: customerA,
    originCity: "Shanghai",
    destinationCity: "Beijing",
    amount: { amount: 1000, currency: "CNY" },
    validFrom: "2026-12-01",
    validTo: "2026-12-31",
    note: "Fuel",
  });
  remoteRule = await surcharges.create(tenantId, {
    amount: { amount: 500, currency: "USD" },
    note: "Remote area",
  });
  await surcharges.create(tenantId, {
    customerId: customerA,
    amount: { amount: 700, currency: "CNY" },
    validTo: "2026-12-01",
    note: "Expired",
  });
  await surcharges.create(tenantId, {
    customerId: customerA,
    originCity: "Guangzhou",
    amount: { amount: 800, currency: "CNY" },
    note: "Wrong route",
  });
  const inactive = await surcharges.create(tenantId, {
    customerId: customerA,
    amount: { amount: 600, currency: "CNY" },
    note: "Inactive",
  });
  await surcharges.archive(tenantId, inactive.id);
  await surcharges.create(otherTenant, {
    customerId: customerA,
    amount: { amount: 900, currency: "CNY" },
    note: "Other tenant",
  });
});

afterEach(async () => {
  if (!databaseReady) return;
  await pool.query("delete from billing.margin_daily where tenant_id = any($1::uuid[])", [
    [tenantId, otherTenant, emptyTenant],
  ]);
  await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [
    [tenantId, otherTenant, emptyTenant],
  ]);
});

afterAll(async () => {
  if (databaseReady) {
    await pool.query("delete from billing.surcharge_rule where tenant_id = any($1::uuid[])", [
      [tenantId, otherTenant, emptyTenant],
    ]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("shipment.delivered surcharges", () => {
  it("adds one independent charge and event per matching rule", async () => {
    const events: DomainEventInput[] = [];
    const ctx = makeContext(events);
    const handler = billingModule.createEventHandlers!(ctx)["shipment.delivered"]!;
    const event = deliveredEvent({
      tenantId,
      orderId: orderA,
      customerId: customerA,
      waybillNo: "WB-2026-000201",
    });

    await handler(event, ctx);
    await handler(event, ctx);

    const { rows } = await pool.query<{
      charge_key: string;
      description: string;
      amount: number;
      currency: string;
      origin_city: string;
      destination_city: string;
    }>(
      `select charge_key, description, amount, currency, origin_city, destination_city
         from billing.charge where tenant_id = $1 and order_id = $2
        order by charge_key`,
      [tenantId, orderA],
    );
    expect(rows).toHaveLength(3);
    const byKey = new Map(rows.map((row) => [row.charge_key, row]));
    expect(byKey.get("FREIGHT")).toMatchObject({ amount: 5000, currency: "CNY" });
    expect(byKey.get(`SURCHARGE:${fuelRule.id}`)).toMatchObject({
      amount: 1000,
      currency: "CNY",
      description: "Surcharge: Fuel",
      origin_city: "Shanghai",
      destination_city: "Beijing",
    });
    expect(byKey.get(`SURCHARGE:${remoteRule.id}`)).toMatchObject({
      amount: 500,
      currency: "USD",
      description: "Surcharge: Remote area",
    });
    expect(rows.some((row) => row.description.includes("Expired"))).toBe(false);
    expect(rows.some((row) => row.description.includes("Wrong route"))).toBe(false);
    expect(rows.some((row) => row.description.includes("Inactive"))).toBe(false);
    expect(rows.some((row) => row.description.includes("Other tenant"))).toBe(false);

    expect(events).toHaveLength(3);
    expect(events.every((entry) => entry.name === "charge.created")).toBe(true);
    expect(events.map((entry) => entry.payload)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ orderId: orderA, amount: 5000, currency: "CNY" }),
        expect.objectContaining({ orderId: orderA, amount: 1000, currency: "CNY" }),
        expect.objectContaining({ orderId: orderA, amount: 500, currency: "USD" }),
      ]),
    );
  });

  it("adds only the base charge when no surcharge matches", async () => {
    const events: DomainEventInput[] = [];
    const ctx = makeContext(events);
    const handler = billingModule.createEventHandlers!(ctx)["shipment.delivered"]!;

    await handler(
      deliveredEvent({
        tenantId: emptyTenant,
        orderId: orderB,
        customerId: customerB,
        waybillNo: "WB-2026-000202",
      }),
      ctx,
    );

    const { rows } = await pool.query<{ charge_key: string; amount: number }>(
      `select charge_key, amount from billing.charge where tenant_id = $1 and order_id = $2`,
      [emptyTenant, orderB],
    );
    expect(rows).toEqual([{ charge_key: "FREIGHT", amount: 5000 }]);
    expect(events).toHaveLength(1);
  });
});
