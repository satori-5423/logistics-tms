import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { MdmPort } from "@logistics/contracts";
import { OrderMetricsService } from "./metrics-service.ts";
import { createTestPool, deleteTenantData, prepareOrdersDatabase } from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareOrdersDatabase(pool);

describe.skipIf(!databaseReady)("order shipment metrics", () => {
  const tenantId = randomUUID();
  const heavyItem = randomUUID();
  const lightItem = randomUUID();

  const mdm = {
    getItem: async (_tenantId: string, id: string) =>
      id === heavyItem
        ? { id, sku: "H", name: "Heavy", unit: "PCS", weightKg: 2.5, volumeM3: 0.1, batchTracked: false, expiryTracked: false }
        : id === lightItem
          ? { id, sku: "L", name: "Light", unit: "PCS", weightKg: 0.5, volumeM3: 0.01, batchTracked: false, expiryTracked: false }
          : null,
  } as unknown as MdmPort;

  const service = new OrderMetricsService(pool, mdm);

  afterAll(async () => {
    if (databaseReady) {
      await deleteTenantData(pool, [tenantId]);
      await pool.end();
    }
  });

  async function createOrder(lines: Array<{ itemId: string; quantity: number }>): Promise<string> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, 'CREATED')`,
      [orderId, tenantId, `TEST-${orderId.slice(0, 8)}`, randomUUID(), randomUUID()],
    );
    for (const line of lines) {
      await pool.query(
        `insert into orders.sales_order_line (id, order_id, item_id, item_name, quantity)
         values ($1, $2, $3, 'x', $4)`,
        [randomUUID(), orderId, line.itemId, line.quantity],
      );
    }
    return orderId;
  }

  it("sums weight, volume and pieces from the order lines", async () => {
    const orderId = await createOrder([
      { itemId: heavyItem, quantity: 2 },
      { itemId: lightItem, quantity: 4 },
    ]);
    const metrics = await service.getShipmentMetrics(tenantId, orderId);
    expect(metrics).toEqual({ weightKg: 7, volumeM3: 0.24, pieces: 6 });
  });

  it("returns null for an unknown order", async () => {
    await expect(service.getShipmentMetrics(tenantId, randomUUID())).resolves.toBeNull();
  });

  it("does not leak another tenant's order", async () => {
    const orderId = await createOrder([{ itemId: heavyItem, quantity: 1 }]);
    await expect(service.getShipmentMetrics(randomUUID(), orderId)).resolves.toBeNull();
  });
});
