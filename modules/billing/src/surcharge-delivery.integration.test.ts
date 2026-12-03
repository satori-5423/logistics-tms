import { randomUUID } from "node:crypto";
import type { AnyDomainEvent, DomainEventInput, ModuleContext, Waybill } from "@logistics/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { billingModule } from "./module.ts";
import { SurchargeService, type SurchargeRule } from "./surcharge-service.ts";
import { createBillingTestContext, createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

const pool = createTestPool();
const tenantId = randomUUID();
const otherTenant = randomUUID();
const emptyTenant = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
const orderA = randomUUID();
const orderB = randomUUID();

let fuelRule: SurchargeRule;
let remoteRule: SurchargeRule;

const databaseReady = await prepareBillingDatabase(pool);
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
  return createBillingTestContext(pool, {
    tenantId,
    publishedEvents: events,
    ports: {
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
  });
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
  await deleteBillingTenantRows(pool, "margin_daily", [tenantId, otherTenant, emptyTenant]);
  await deleteBillingTenantRows(pool, "charge", [tenantId, otherTenant, emptyTenant]);
});

afterAll(async () => {
  if (databaseReady) {
    await deleteBillingTenantRows(pool, "surcharge_rule", [tenantId, otherTenant, emptyTenant]);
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
