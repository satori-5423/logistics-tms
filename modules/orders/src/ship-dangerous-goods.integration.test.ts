import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Principal } from "@logistics/contracts";
import {
  createOrdersTestApp,
  createTestContext,
  createTestPool,
  deleteTenantData,
  prepareOrdersDatabase,
  type OrdersTestApp,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareOrdersDatabase(pool);

const now = "2026-12-16T00:00:00.000Z";

describe.skipIf(!databaseReady)("ship dangerous goods flag", () => {
  const tenantId = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const staff: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "staff",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };

  const customer = {
    id: customerId,
    code: "CUS-1",
    name: "Aurora Retail",
    contactName: null,
    contactPhone: null,
    email: null,
    city: "Shanghai",
    createdAt: now,
  };
  const warehouse = {
    id: warehouseId,
    code: "WH-1",
    name: "Shanghai DC",
    city: "Shanghai",
    address: null,
    active: true,
    createdAt: now,
  };
  const carrier = {
    id: randomUUID(),
    code: "CAR-1",
    name: "Fast Freight",
    mode: "ROAD" as const,
    active: true,
    createdAt: now,
  };

  let app: OrdersTestApp | undefined;
  let itemLookups: string[] = [];
  let waybillPayloads: Array<Record<string, unknown>> = [];

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await deleteTenantData(pool, [tenantId]);
    itemLookups = [];
    waybillPayloads = [];
  });

  afterAll(async () => {
    if (databaseReady) await pool.end();
  });

  async function insertOrder(
    lines: Array<{ itemId: string; itemName?: string; quantity?: number }>,
  ): Promise<string> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, 'ALLOCATED')`,
      [orderId, tenantId, `ORD-${orderId}`, customerId, warehouseId],
    );
    for (const line of lines) {
      await pool.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity)
         values ($1, $2, $3, $4, $5)`,
        [
          randomUUID(),
          orderId,
          line.itemId,
          line.itemName ?? "Item",
          line.quantity ?? 1,
        ],
      );
    }
    return orderId;
  }

  async function buildApp(items: Map<string, { dangerousGoods?: boolean }>): Promise<OrdersTestApp> {
    const ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantId,
      events: { publish: async () => undefined },
      clock: { now: () => new Date(now) },
      ports: {
        mdm: {
          getCustomer: async () => customer,
          getWarehouse: async () => warehouse,
          getDefaultCarrier: async () => carrier,
          getItem: async (_tenantId: string, itemId: string) => {
            itemLookups.push(itemId);
            const item = items.get(itemId);
            if (!item) return null;
            return {
              id: itemId,
              sku: `SKU-${itemId.slice(0, 4)}`,
              name: `Item ${itemId.slice(0, 4)}`,
              unit: "PCS",
              weightKg: 1,
              volumeM3: 0.1,
              batchTracked: false,
              expiryTracked: false,
              dangerousGoods: item.dangerousGoods ?? false,
            };
          },
          customerNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, customer.name])),
          warehouseNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, warehouse.name])),
        },
        outbound: {
          createShipment: async () => ({ id: randomUUID() }),
          markDispatched: async () => undefined,
        },
        transport: {
          createWaybill: async (input: { tenantId: string; payload: Record<string, unknown> }) => {
            waybillPayloads.push(input.payload);
            return { waybillNo: `WB-${randomUUID().slice(0, 8)}` };
          },
        },
        stock: {
          commit: async () => undefined,
        },
      },
    });
    app = await createOrdersTestApp(ctx, staff);
    return app;
  }

  it("passes dangerousGoods false for an ordinary order", async () => {
    const itemId = randomUUID();
    const orderId = await insertOrder([{ itemId }]);
    const server = await buildApp(new Map([[itemId, { dangerousGoods: false }]]));

    const response = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/ship`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: orderId, status: "SHIPPED" });
    expect(itemLookups).toEqual([itemId]);
    expect(waybillPayloads).toHaveLength(1);
    expect(waybillPayloads[0]).toMatchObject({
      orderId,
      customerId,
      carrierId: carrier.id,
      carrierName: carrier.name,
      dangerousGoods: false,
    });
  });

  it("passes dangerousGoods true when any order item is dangerous and deduplicates lookups", async () => {
    const hazardousItem = randomUUID();
    const plainItem = randomUUID();
    const orderId = await insertOrder([
      { itemId: hazardousItem, itemName: "Chemical", quantity: 1 },
      { itemId: hazardousItem, itemName: "Chemical", quantity: 2 },
      { itemId: plainItem, itemName: "Widget", quantity: 1 },
    ]);
    const server = await buildApp(
      new Map([
        [hazardousItem, { dangerousGoods: true }],
        [plainItem, { dangerousGoods: false }],
      ]),
    );

    const response = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/ship`,
    });

    expect(response.statusCode).toBe(200);
    expect(itemLookups).toHaveLength(2);
    expect(itemLookups).toEqual(expect.arrayContaining([hazardousItem, plainItem]));
    expect(waybillPayloads).toHaveLength(1);
    expect(waybillPayloads[0]).toMatchObject({ orderId, dangerousGoods: true });
  });

  it("treats missing master data items as non-dangerous without failing shipment", async () => {
    const missingItem = randomUUID();
    const orderId = await insertOrder([{ itemId: missingItem }]);
    const server = await buildApp(new Map());

    const response = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/ship`,
    });

    expect(response.statusCode).toBe(200);
    expect(itemLookups).toEqual([missingItem]);
    expect(waybillPayloads).toHaveLength(1);
    expect(waybillPayloads[0]).toMatchObject({ orderId, dangerousGoods: false });
  });
});
