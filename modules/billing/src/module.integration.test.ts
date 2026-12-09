import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AnyDomainEvent,
  ModuleContext,
  Money,
  ShipmentMetrics,
  Waybill,
} from "@logistics/contracts";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { billingModule } from "./module.ts";
import { RateRepository } from "./rate-repository.ts";
import { RateService } from "./rate-service.ts";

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
      `billing event integration tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();
const rates = new RateService(new RateRepository(pool));

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await pool.query("delete from billing.margin_daily where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.rate_card where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

function deliveredEvent(input: {
  tenantId: string;
  orderId: string;
  customerId: string;
  waybillNo: string;
  occurredAt: string;
}): AnyDomainEvent {
  return {
    id: randomUUID(),
    name: "shipment.delivered",
    version: 1,
    tenantId: input.tenantId,
    occurredAt: input.occurredAt,
    payload: {
      waybillNo: input.waybillNo,
      orderId: input.orderId,
      customerId: input.customerId,
    },
  } as AnyDomainEvent;
}

function makeContext(
  metrics: ShipmentMetrics | null,
  waybill: Partial<Waybill> | null,
): ModuleContext {
  const billing = new BillingService(pool, { publish: async () => undefined });
  const carrierId = randomUUID();
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-09T10:00:00.000Z") },
    config: {
      nodeEnv: "test",
      apiPort: 0,
      databaseUrl: connectionString,
      jwtSecret: "test",
      defaultTenantId: tenants[0] ?? randomUUID(),
      defaultTenantSlug: "test",
      corsOrigins: [],
      publicTrackingEnabled: true,
    },
    ports: {
      billing,
      orders: { getShipmentMetrics: async () => metrics },
      transport: {
        getByWaybillNo: async () =>
          waybill === null
            ? null
            : ({
                ...waybill,
                originCity: "Shanghai",
                destinationCity: "Beijing",
                carrierId,
                carrierName: "Test Carrier",
              } as Waybill),
      },
    },
  } as unknown as ModuleContext;
}

describe.skipIf(!databaseReady)("shipment.delivered pricing", () => {
  it("prices the shipment with the matching rule and stores the snapshot", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const orderId = randomUUID();
    const card = await rates.createCard(tenantId, { name: "Contract", customerId });
    const rule = await rates.createRule(tenantId, {
      rateCardId: card.id,
      name: "Shanghai to Beijing",
      basis: "WEIGHT",
      unitPrice: money(1500),
      minimumCharge: money(5000),
      originCity: "Shanghai",
      destinationCity: "Beijing",
    });

    const ctx = makeContext({ weightKg: 2, volumeM3: 0, pieces: 0 }, {});
    const handler = billingModule.createEventHandlers!(ctx)["shipment.delivered"]!;
    await handler(
      deliveredEvent({
        tenantId,
        orderId,
        customerId,
        waybillNo: "WB-2026-000001",
        occurredAt: "2026-12-09T10:00:00.000Z",
      }),
      ctx,
    );

    const { rows } = await pool.query<{
      amount: number;
      rate_card_id: string;
      rate_rule_id: string;
      basis: string;
      billable_quantity: string;
      minimum_applied: boolean;
      origin_city: string | null;
      destination_city: string | null;
      carrier_id: string | null;
      carrier_name: string | null;
    }>(
      `select amount, rate_card_id, rate_rule_id, basis, billable_quantity, minimum_applied,
              origin_city, destination_city, carrier_id, carrier_name
         from billing.charge where tenant_id = $1 and order_id = $2`,
      [tenantId, orderId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.amount).toBe(5000);
    expect(rows[0]?.rate_card_id).toBe(card.id);
    expect(rows[0]?.rate_rule_id).toBe(rule.id);
    expect(rows[0]?.basis).toBe("WEIGHT");
    expect(Number(rows[0]?.billable_quantity)).toBe(2);
    expect(rows[0]?.minimum_applied).toBe(true);
    expect(rows[0]?.origin_city).toBe("Shanghai");
    expect(rows[0]?.destination_city).toBe("Beijing");
    expect(rows[0]?.carrier_id).not.toBeNull();
    expect(rows[0]?.carrier_name).toBe("Test Carrier");

    const { rows: marginRows } = await pool.query<{
      revenue_amount: number;
      charge_count: number;
      origin_city: string;
      destination_city: string;
    }>(
      `select revenue_amount, charge_count, origin_city, destination_city
         from billing.margin_daily
        where tenant_id = $1 and customer_id = $2`,
      [tenantId, customerId],
    );
    expect(marginRows).toHaveLength(1);
    expect(marginRows[0]?.revenue_amount).toBe(5000);
    expect(marginRows[0]?.charge_count).toBe(1);
    expect(marginRows[0]?.origin_city).toBe("Shanghai");
    expect(marginRows[0]?.destination_city).toBe("Beijing");

    await handler(
      deliveredEvent({
        tenantId,
        orderId,
        customerId,
        waybillNo: "WB-2026-000001",
        occurredAt: "2026-12-09T10:00:00.000Z",
      }),
      ctx,
    );
    const { rows: again } = await pool.query(
      `select id from billing.charge where tenant_id = $1 and order_id = $2`,
      [tenantId, orderId],
    );
    expect(again).toHaveLength(1);
  });

  it("falls back to the flat fee when order metrics are unavailable", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const orderId = randomUUID();
    const ctx = makeContext(null, null);
    const handler = billingModule.createEventHandlers!(ctx)["shipment.delivered"]!;

    await handler(
      deliveredEvent({
        tenantId,
        orderId,
        customerId,
        waybillNo: "WB-2026-000002",
        occurredAt: "2026-12-09T10:00:00.000Z",
      }),
      ctx,
    );

    const { rows } = await pool.query<{ amount: number; rate_rule_id: string | null }>(
      `select amount, rate_rule_id from billing.charge where tenant_id = $1 and order_id = $2`,
      [tenantId, orderId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.amount).toBe(5000);
    expect(rows[0]?.rate_rule_id).toBeNull();
  });
});
