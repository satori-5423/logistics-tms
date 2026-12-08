import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MdmPort } from "@logistics/contracts";
import { OrderMetricsService } from "./metrics-service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("order shipment metrics", () => {
  const tenantId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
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

  let pool: Pool;
  let service: OrderMetricsService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    service = new OrderMetricsService(pool, mdm);
  });

  afterAll(async () => {
    await pool.query(`delete from orders.sales_order where tenant_id = $1`, [tenantId]);
    await pool.end();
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
