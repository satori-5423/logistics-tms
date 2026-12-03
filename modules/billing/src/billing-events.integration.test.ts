import { randomUUID } from "node:crypto";
import type { DomainEventInput } from "@logistics/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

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
    await deleteBillingTenantRows(pool, "charge", tenants);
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
