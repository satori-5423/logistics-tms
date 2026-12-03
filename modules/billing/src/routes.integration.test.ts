import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Principal } from "@logistics/contracts";
import { createBillingTestApp, createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareBillingDatabase(pool);

describe.skipIf(!databaseReady)("billing charge scoping", () => {
  const tenantId = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();

  let app: FastifyInstance;
  let principal: Principal;

  const customerPrincipal = (customerId: string | undefined): Principal => ({
    userId: randomUUID(),
    tenantId,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    ...(customerId ? { customerId } : {}),
  });

  const staffPrincipal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "finance",
    roles: ["finance"],
    permissions: ["billing:read", "billing:write"],
  };

  afterAll(async () => {
    await pool.end();
  });

  afterEach(async () => {
    await app.close();
    await deleteBillingTenantRows(pool, "charge", tenantId);
  });

  async function buildApp(as: Principal): Promise<void> {
    principal = as;
    app = createBillingTestApp(pool, principal, {
      tenantId,
      clock: () => new Date(),
    });
    await app.ready();
  }

  async function insertCharge(customerId: string | null, amount: number): Promise<void> {
    await pool.query(
      `insert into billing.charge
         (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency)
       values ($1, $2, $3, $4, null, $5, $6, 'CNY')`,
      [randomUUID(), tenantId, customerId, randomUUID(), `charge-${amount}`, amount],
    );
  }

  it("returns only the bound customer's charges", async () => {
    await insertCharge(customerA, 1000);
    await insertCharge(customerB, 2000);
    await insertCharge(null, 3000);

    await buildApp(customerPrincipal(customerA));
    const response = await app.inject({ method: "GET", url: "/api/v1/charges" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: Array<{ customerId: string; amount: { amount: number } }> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.customerId).toBe(customerA);
    expect(body.items[0]?.amount.amount).toBe(1000);
  });

  it("rejects an unbound customer account", async () => {
    await buildApp(customerPrincipal(undefined));
    const response = await app.inject({ method: "GET", url: "/api/v1/charges" });
    expect(response.statusCode).toBe(403);
  });

  it("keeps the full tenant view for staff with billing:read", async () => {
    await insertCharge(customerA, 1000);
    await insertCharge(customerB, 2000);
    await insertCharge(null, 3000);

    await buildApp(staffPrincipal);
    const response = await app.inject({ method: "GET", url: "/api/v1/charges" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: unknown[] };
    expect(body.items).toHaveLength(3);
  });
});
