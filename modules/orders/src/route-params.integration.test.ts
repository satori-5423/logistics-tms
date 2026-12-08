import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

describe.skipIf(!databaseReady)("orders route uuid parameters", () => {
  const tenantId = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const orderId = randomUUID();

  const staff: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "staff",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };
  const customer: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    customerId,
  };

  let app: OrdersTestApp;

  beforeAll(async () => {
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, 'CREATED')`,
      [orderId, tenantId, `ORD-${orderId.slice(0, 8)}`, customerId, warehouseId],
    );
    const ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantId,
      events: { publish: async () => undefined },
      clock: { now: () => new Date(now) },
      ports: {
        mdm: {
          getCustomer: async () => null,
          getWarehouse: async () => null,
          getItem: async () => null,
          getDefaultCarrier: async () => null,
          customerNames: async () => new Map<string, string>(),
          warehouseNames: async () => new Map<string, string>(),
        },
        reference: { next: async () => 1 },
      },
    });
    app = await createOrdersTestApp(ctx, staff);
  });

  afterAll(async () => {
    if (databaseReady) {
      await app?.close();
      await deleteTenantData(pool, [tenantId]);
      await pool.end();
    }
  });

  async function expectOrderNotFound(
    cases: Array<{
      method: "GET" | "POST" | "PATCH" | "DELETE";
      url: string;
      payload?: Record<string, unknown>;
    }>,
    expectedMessage = "order not found",
  ): Promise<void> {
    for (const request of cases) {
      const response = await app.inject({
        method: request.method,
        url: request.url,
        ...(request.payload === undefined ? {} : { payload: request.payload }),
      });
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(404);
      expect(response.json().error, `${request.method} ${request.url}`).toMatchObject({
        code: "NOT_FOUND",
        message: expectedMessage,
      });
    }
  }

  it("returns 404 for malformed order ids on staff routes", async () => {
    app.setPrincipal(staff);
    await expectOrderNotFound([
      { method: "GET", url: "/api/v1/orders/not-a-uuid" },
      { method: "POST", url: "/api/v1/orders/not-a-uuid/approve" },
      { method: "POST", url: "/api/v1/orders/not-a-uuid/reject", payload: {} },
      { method: "PATCH", url: "/api/v1/orders/not-a-uuid/priority", payload: { priority: 10 } },
      { method: "POST", url: "/api/v1/orders/not-a-uuid/allocate" },
      { method: "POST", url: "/api/v1/orders/not-a-uuid/ship" },
      { method: "POST", url: "/api/v1/orders/not-a-uuid/cancel" },
      {
        method: "POST",
        url: "/api/v1/orders/not-a-uuid/split",
        payload: { lines: [{ lineId: randomUUID(), quantity: 1 }] },
      },
      { method: "GET", url: "/api/v1/orders/not-a-uuid/revisions" },
      { method: "GET", url: "/api/v1/orders/not-a-uuid/revisions/1" },
      { method: "GET", url: "/api/v1/orders/not-a-uuid/timeline" },
      { method: "GET", url: "/api/v1/orders/not-a-uuid/attachments" },
      {
        method: "POST",
        url: "/api/v1/orders/not-a-uuid/attachments",
        payload: { fileId: randomUUID() },
      },
      {
        method: "DELETE",
        url: `/api/v1/orders/not-a-uuid/attachments/${randomUUID()}`,
      },
    ]);
  });

  it("returns 404 for malformed attachment ids on an existing order", async () => {
    app.setPrincipal(staff);
    const response = await app.inject({
      method: "DELETE",
      url: `/api/v1/orders/${orderId}/attachments/not-a-uuid`,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toMatchObject({
      code: "NOT_FOUND",
      message: "attachment not found",
    });
  });

  it("returns 404 for malformed order ids on customer routes", async () => {
    app.setPrincipal(customer);
    await expectOrderNotFound([
      { method: "GET", url: "/api/v1/customer/orders/not-a-uuid" },
      { method: "PATCH", url: "/api/v1/customer/orders/not-a-uuid/draft", payload: {} },
      { method: "POST", url: "/api/v1/customer/orders/not-a-uuid/submit" },
    ]);
  });

  it("returns 404 for malformed template ids", async () => {
    app.setPrincipal(staff);
    await expectOrderNotFound(
      [
        { method: "PATCH", url: "/api/v1/order-templates/not-a-uuid", payload: { name: "Updated" } },
        { method: "DELETE", url: "/api/v1/order-templates/not-a-uuid" },
        { method: "POST", url: "/api/v1/order-templates/not-a-uuid/instantiate" },
      ],
      "template not found",
    );
  });

  it("still returns 404 for a well-formed unknown order id", async () => {
    app.setPrincipal(staff);
    const response = await app.inject({ method: "GET", url: `/api/v1/orders/${randomUUID()}` });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toMatchObject({
      code: "NOT_FOUND",
      message: "order not found",
    });
  });

});
