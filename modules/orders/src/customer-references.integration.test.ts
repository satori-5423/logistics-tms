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

describe.skipIf(!databaseReady)("customer reference lookup", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const orderCustomer = randomUUID();
  const templateCustomer = randomUUID();
  const tenantBOrderCustomer = randomUUID();
  const tenantBTemplateCustomer = randomUUID();
  const unusedCustomer = randomUUID();

  const service = new OrderMetricsService(pool, {} as MdmPort);

  beforeAll(async () => {
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, 'CREATED')`,
      [randomUUID(), tenantA, "ORD-REF-1", orderCustomer, randomUUID()],
    );
    await pool.query(
      `insert into orders.order_template
         (id, tenant_id, name, customer_id, warehouse_id, cadence, next_run_on, payload)
       values ($1, $2, $3, $4, $5, 'DAILY', '2026-01-01', '{}'::jsonb)`,
      [randomUUID(), tenantA, "TEMPLATE-REF-1", templateCustomer, randomUUID()],
    );
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, 'CREATED')`,
      [randomUUID(), tenantB, "ORD-REF-2", tenantBOrderCustomer, randomUUID()],
    );
    await pool.query(
      `insert into orders.order_template
         (id, tenant_id, name, customer_id, warehouse_id, cadence, next_run_on, payload)
       values ($1, $2, $3, $4, $5, 'DAILY', '2026-01-01', '{}'::jsonb)`,
      [randomUUID(), tenantB, "TEMPLATE-REF-2", tenantBTemplateCustomer, randomUUID()],
    );
  });

  afterAll(async () => {
    if (databaseReady) {
      await deleteTenantData(pool, [tenantA, tenantB]);
      await pool.end();
    }
  });

  it("returns true when the tenant has an order for the customer", async () => {
    await expect(service.hasCustomerReferences(tenantA, orderCustomer)).resolves.toBe(true);
  });

  it("returns true when only an order template references the customer", async () => {
    await expect(service.hasCustomerReferences(tenantA, templateCustomer)).resolves.toBe(true);
  });

  it("returns false when the customer has no references", async () => {
    await expect(service.hasCustomerReferences(tenantA, unusedCustomer)).resolves.toBe(false);
    await expect(service.hasCustomerReferences(tenantB, unusedCustomer)).resolves.toBe(false);
  });

  it("scopes order and template references to the tenant", async () => {
    await expect(service.hasCustomerReferences(tenantB, orderCustomer)).resolves.toBe(false);
    await expect(service.hasCustomerReferences(tenantB, templateCustomer)).resolves.toBe(false);
    await expect(service.hasCustomerReferences(tenantA, tenantBOrderCustomer)).resolves.toBe(false);
    await expect(service.hasCustomerReferences(tenantA, tenantBTemplateCustomer)).resolves.toBe(false);
    await expect(service.hasCustomerReferences(tenantB, tenantBOrderCustomer)).resolves.toBe(true);
    await expect(service.hasCustomerReferences(tenantB, tenantBTemplateCustomer)).resolves.toBe(true);
  });
});
