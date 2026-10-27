import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DomainEventInput } from "@logistics/contracts";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";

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
      `billing event tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("BillingService charge.created", () => {
  it("publishes one event per inserted charge and none for a replay", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const orderId = randomUUID();
    const published: DomainEventInput[] = [];
    const service = new BillingService(pool, {
      publish: async (_db, event) => {
        published.push(event);
      },
    });

    const input = {
      tenantId,
      customerId,
      orderId,
      waybillNo: "WB-2026-000001",
      description: "Freight charge",
      amount: { amount: 5000, currency: "CNY" },
    };
    await service.createCharge(input);
    await service.createCharge(input);

    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      name: "charge.created",
      tenantId,
      payload: {
        orderId,
        amount: 5000,
        currency: "CNY",
      },
    });

    const { rows } = await pool.query<{ id: string }>(
      `select id from billing.charge where tenant_id = $1 and order_id = $2`,
      [tenantId, orderId],
    );
    const payload = published[0]?.payload as { chargeId: string };
    expect(payload.chargeId).toBe(rows[0]?.id);
  });

  it("publishes an event for every distinct order and charge kind", async () => {
    const tenantId = newTenant();
    const customerId = randomUUID();
    const published: DomainEventInput[] = [];
    const service = new BillingService(pool, {
      publish: async (_db, event) => {
        published.push(event);
      },
    });

    await service.createCharge({
      tenantId,
      customerId,
      orderId: randomUUID(),
      description: "Freight charge",
      amount: { amount: 1000, currency: "CNY" },
    });
    await service.createCharge({
      tenantId,
      customerId,
      orderId: randomUUID(),
      description: "Surcharge",
      chargeKey: "SURCHARGE",
      amount: { amount: 200, currency: "CNY" },
    });

    expect(published).toHaveLength(2);
    expect(published.map((event) => event.name)).toEqual(["charge.created", "charge.created"]);
  });
});
