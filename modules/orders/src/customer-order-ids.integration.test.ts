import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MdmPort } from "@logistics/contracts";
import { OrderMetricsService } from "./metrics-service.ts";
import {
  createTestPool,
  deleteTenantData,
  prepareOrdersDatabase,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareOrdersDatabase(pool);

describe.skipIf(!databaseReady)("customer order id lookup", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();

  const oldOrder = randomUUID();
  const midOrder = randomUUID();
  const tieLowOrder = "00000000-0000-4000-8000-000000000001";
  const tieHighOrder = "00000000-0000-4000-8000-000000000002";

  const service = new OrderMetricsService(pool, {} as MdmPort);

  beforeAll(async () => {
    const orders: Array<{
      id: string;
      tenantId: string;
      customerId: string;
      createdAt: string;
    }> = [
      { id: oldOrder, tenantId: tenantA, customerId: customerA, createdAt: "2026-01-01T00:00:00.000Z" },
      { id: midOrder, tenantId: tenantA, customerId: customerA, createdAt: "2026-01-02T00:00:00.000Z" },
      { id: tieLowOrder, tenantId: tenantA, customerId: customerA, createdAt: "2026-01-03T00:00:00.000Z" },
      { id: tieHighOrder, tenantId: tenantA, customerId: customerA, createdAt: "2026-01-03T00:00:00.000Z" },
      { id: randomUUID(), tenantId: tenantA, customerId: customerB, createdAt: "2026-01-04T00:00:00.000Z" },
      { id: randomUUID(), tenantId: tenantB, customerId: customerA, createdAt: "2026-01-05T00:00:00.000Z" },
    ];
    for (const order of orders) {
      await pool.query(
        `insert into orders.sales_order
           (id, tenant_id, reference, customer_id, warehouse_id, status, created_at)
         values ($1, $2, $3, $4, $5, 'CREATED', $6)`,
        [
          order.id,
          order.tenantId,
          `ORD-${order.id}`,
          order.customerId,
          randomUUID(),
          order.createdAt,
        ],
      );
    }
  });

  afterAll(async () => {
    if (databaseReady) {
      await deleteTenantData(pool, [tenantA, tenantB]);
      await pool.end();
    }
  });

  it("returns only the tenant and customer orders ordered by created_at desc, id desc", async () => {
    await expect(service.listCustomerOrderIds(tenantA, customerA)).resolves.toEqual([
      tieHighOrder,
      tieLowOrder,
      midOrder,
      oldOrder,
    ]);
  });

  it("applies and clamps the limit", async () => {
    await expect(service.listCustomerOrderIds(tenantA, customerA, 2)).resolves.toEqual([
      tieHighOrder,
      tieLowOrder,
    ]);
    await expect(service.listCustomerOrderIds(tenantA, customerA, 0)).resolves.toEqual([tieHighOrder]);
    await expect(service.listCustomerOrderIds(tenantA, customerA, 2000)).resolves.toEqual([
      tieHighOrder,
      tieLowOrder,
      midOrder,
      oldOrder,
    ]);
  });

  it("returns an empty list when the customer has no orders", async () => {
    await expect(service.listCustomerOrderIds(tenantA, randomUUID())).resolves.toEqual([]);
    await expect(service.listCustomerOrderIds(tenantB, randomUUID())).resolves.toEqual([]);
  });
});
