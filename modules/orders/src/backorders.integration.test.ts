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

describe.skipIf(!databaseReady)("order backorders", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const warehouseA = randomUUID();
  const itemA = randomUUID();
  const itemB = randomUUID();
  const itemC = randomUUID();

  const staffA: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "staff-a",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };
  const readOnlyStaff: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "read-only",
    roles: ["staff"],
    permissions: ["orders:read"],
  };
  const writeOnlyStaff: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "write-only",
    roles: ["staff"],
    permissions: ["orders:write"],
  };
  const customerAPrincipal: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "customer-a",
    roles: ["customer"],
    permissions: [],
    customerId: customerA,
  };
  const customerBPrincipal: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "customer-b",
    roles: ["customer"],
    permissions: [],
    customerId: customerB,
  };
  const unboundCustomer: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "unbound",
    roles: ["customer"],
    permissions: [],
  };

  let app: OrdersTestApp | undefined;
  let audits: Array<Record<string, unknown>> = [];
  let stockCalls: Array<{
    tenantId: string;
    warehouseId: string;
    lines: Array<{ itemId: string; quantity: number }>;
  }> = [];
  let stockAvailable = new Map<string, number>();

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await deleteTenantData(pool, [tenantA, tenantB]);
    audits = [];
    stockCalls = [];
    stockAvailable = new Map();
  });

  afterAll(async () => {
    if (databaseReady) await pool.end();
  });

  async function insertOrder(
    tenantId: string,
    customerId: string,
    status = "CREATED",
    lines: Array<{ itemId: string; itemName: string; quantity: number }> = [],
  ): Promise<string> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, $6)`,
      [orderId, tenantId, `ORD-${orderId}`, customerId, warehouseA, status],
    );
    for (const line of lines) {
      await pool.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity)
         values ($1, $2, $3, $4, $5)`,
        [randomUUID(), orderId, line.itemId, line.itemName, line.quantity],
      );
    }
    return orderId;
  }

  async function buildApp(as: Principal): Promise<OrdersTestApp> {
    const ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantA,
      events: { publish: async () => undefined },
      clock: { now: () => new Date(now) },
      ports: {
        audit: {
          record: async (input: Record<string, unknown>) => {
            audits.push(input);
          },
        },
        stock: {
          checkAvailability: async (
            tenantId: string,
            warehouseId: string,
            lines: Array<{ itemId: string; quantity: number }>,
          ) => {
            stockCalls.push({ tenantId, warehouseId, lines });
            const shortages = lines
              .filter((line) => (stockAvailable.get(line.itemId) ?? 0) < line.quantity)
              .map((line) => ({
                itemId: line.itemId,
                requested: line.quantity,
                available: stockAvailable.get(line.itemId) ?? 0,
              }));
            return { ok: shortages.length === 0, shortages };
          },
        },
      },
    });
    app = await createOrdersTestApp(ctx, as);
    return app;
  }

  interface BackorderDto {
    id: string;
    orderId: string;
    itemId: string;
    itemName: string;
    requested: number;
    available: number;
    shortfall: number;
    status: "OPEN" | "CANCELLED" | "FULFILLED";
    createdAt: string;
    updatedAt: string;
  }

  async function createBackorder(server: OrdersTestApp, orderId: string) {
    return server.inject({ method: "POST", url: `/api/v1/orders/${orderId}/backorder` });
  }

  it("creates backorders from aggregated shortage lines and records an audit entry", async () => {
    const orderId = await insertOrder(tenantA, customerA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
      { itemId: itemA, itemName: "Widget", quantity: 3 },
      { itemId: itemB, itemName: "Alpha", quantity: 4 },
    ]);
    stockAvailable = new Map([
      [itemA, 1],
      [itemB, 0],
    ]);
    const server = await buildApp(staffA);

    const response = await createBackorder(server, orderId);
    expect(response.statusCode).toBe(200);
    const body = response.json() as { items: BackorderDto[] };
    expect(body.items.map((item) => item.itemName)).toEqual(["Alpha", "Widget"]);
    expect(body.items[0]).toMatchObject({
      orderId,
      itemId: itemB,
      itemName: "Alpha",
      requested: 4,
      available: 0,
      shortfall: 4,
      status: "OPEN",
    });
    expect(body.items[1]).toMatchObject({
      orderId,
      itemId: itemA,
      itemName: "Widget",
      requested: 5,
      available: 1,
      shortfall: 4,
      status: "OPEN",
    });
    expect(body.items[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.items[0]?.createdAt).toEqual(expect.any(String));

    expect(stockCalls).toHaveLength(1);
    expect(stockCalls[0]).toMatchObject({ tenantId: tenantA, warehouseId: warehouseA });
    expect(stockCalls[0]?.lines).toHaveLength(2);
    expect(stockCalls[0]?.lines).toEqual(
      expect.arrayContaining([
        { itemId: itemA, quantity: 5 },
        { itemId: itemB, quantity: 4 },
      ]),
    );

    const { rows } = await pool.query<{
      id: string;
      item_id: string;
      item_name: string;
      requested: number;
      available: number;
      shortfall: number;
      status: string;
    }>(
      `select id, item_id, item_name, requested, available, shortfall, status
         from orders.backorder
        where tenant_id = $1 and order_id = $2
        order by item_name asc, id asc`,
      [tenantA, orderId],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      item_id: itemB,
      item_name: "Alpha",
      requested: 4,
      available: 0,
      shortfall: 4,
      status: "OPEN",
    });
    expect(rows[1]).toMatchObject({
      item_id: itemA,
      item_name: "Widget",
      requested: 5,
      available: 1,
      shortfall: 4,
      status: "OPEN",
    });

    expect(audits).toEqual([
      {
        tenantId: tenantA,
        actorUserId: staffA.userId,
        action: "order.backorder.create",
        entity: "order",
        entityId: orderId,
        data: { orderId, itemCount: 2, shortfallTotal: 8 },
      },
    ]);
  });

  it("reuses existing OPEN rows, updates shortage figures and drops stale OPEN rows", async () => {
    const orderId = await insertOrder(tenantA, customerA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 3 },
      { itemId: itemB, itemName: "Alpha", quantity: 2 },
    ]);
    stockAvailable = new Map([
      [itemA, 1],
      [itemB, 0],
    ]);
    const server = await buildApp(staffA);

    const first = await createBackorder(server, orderId);
    expect(first.statusCode).toBe(200);
    const firstItems = (first.json() as { items: BackorderDto[] }).items;
    const firstIds = new Map(firstItems.map((item) => [item.itemId, item.id]));

    stockAvailable = new Map([
      [itemA, 2],
      [itemB, 1],
    ]);
    const second = await createBackorder(server, orderId);
    expect(second.statusCode).toBe(200);
    const secondItems = (second.json() as { items: BackorderDto[] }).items;
    expect(secondItems).toHaveLength(2);
    for (const item of secondItems) {
      expect(item.id).toBe(firstIds.get(item.itemId));
    }
    const itemA2 = secondItems.find((item) => item.itemId === itemA);
    const itemB2 = secondItems.find((item) => item.itemId === itemB);
    expect(itemA2).toMatchObject({ requested: 3, available: 2, shortfall: 1, status: "OPEN" });
    expect(itemB2).toMatchObject({ requested: 2, available: 1, shortfall: 1, status: "OPEN" });

    const countAfterUpdate = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.backorder where tenant_id = $1 and order_id = $2`,
      [tenantA, orderId],
    );
    expect(countAfterUpdate.rows[0]?.total).toBe(2);

    stockAvailable = new Map([
      [itemA, 2],
      [itemB, 10],
    ]);
    const third = await createBackorder(server, orderId);
    expect(third.statusCode).toBe(200);
    const thirdItems = (third.json() as { items: BackorderDto[] }).items;
    expect(thirdItems).toHaveLength(1);
    expect(thirdItems[0]).toMatchObject({
      id: firstIds.get(itemA),
      itemId: itemA,
      requested: 3,
      available: 2,
      shortfall: 1,
      status: "OPEN",
    });
    const remaining = await pool.query<{ item_id: string }>(
      `select item_id from orders.backorder where tenant_id = $1 and order_id = $2`,
      [tenantA, orderId],
    );
    expect(remaining.rows.map((row) => row.item_id)).toEqual([itemA]);
  });

  it("returns 409 when there is no shortage", async () => {
    const orderId = await insertOrder(tenantA, customerA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);
    stockAvailable = new Map([[itemA, 5]]);
    const server = await buildApp(staffA);

    const response = await createBackorder(server, orderId);
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toMatchObject({
      code: "CONFLICT",
      message: "no backorder shortage",
    });
    const { rows } = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.backorder where tenant_id = $1 and order_id = $2`,
      [tenantA, orderId],
    );
    expect(rows[0]?.total).toBe(0);
    expect(audits).toHaveLength(0);
  });

  it("returns 409 when the order is not CREATED", async () => {
    const server = await buildApp(staffA);
    for (const status of ["DRAFT", "PENDING_APPROVAL", "ALLOCATED", "SHIPPED", "DELIVERED", "CANCELLED"]) {
      const orderId = await insertOrder(tenantA, customerA, status, [
        { itemId: itemA, itemName: "Widget", quantity: 2 },
      ]);
      const response = await createBackorder(server, orderId);
      expect(response.statusCode, status).toBe(409);
      expect(response.json().error).toMatchObject({ code: "CONFLICT" });
    }
    expect(stockCalls).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it("returns 404 for unknown, cross-tenant and malformed ids", async () => {
    const orderId = await insertOrder(tenantA, customerA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);
    const otherTenantOrderId = await insertOrder(tenantB, customerB, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);
    const server = await buildApp(staffA);

    const requests = [
      { method: "POST" as const, url: `/api/v1/orders/${randomUUID()}/backorder` },
      { method: "POST" as const, url: `/api/v1/orders/${otherTenantOrderId}/backorder` },
      { method: "POST" as const, url: "/api/v1/orders/not-a-uuid/backorder" },
      { method: "GET" as const, url: `/api/v1/orders/${randomUUID()}/backorders` },
      { method: "GET" as const, url: `/api/v1/orders/${otherTenantOrderId}/backorders` },
      { method: "GET" as const, url: "/api/v1/orders/not-a-uuid/backorders" },
      {
        method: "POST" as const,
        url: `/api/v1/orders/${randomUUID()}/backorders/${randomUUID()}/cancel`,
      },
      {
        method: "POST" as const,
        url: `/api/v1/orders/${orderId}/backorders/${randomUUID()}/cancel`,
      },
      {
        method: "POST" as const,
        url: `/api/v1/orders/${orderId}/backorders/not-a-uuid/cancel`,
      },
      {
        method: "POST" as const,
        url: `/api/v1/orders/not-a-uuid/backorders/${randomUUID()}/cancel`,
      },
    ];
    for (const request of requests) {
      const response = await server.inject(request);
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(404);
      expect(response.json().error).toMatchObject({ code: "NOT_FOUND" });
    }
  });

  it("lists backorders with status filtering and item_name,id ordering", async () => {
    const orderId = await insertOrder(tenantA, customerA, "CREATED", [
      { itemId: itemA, itemName: "Zeta", quantity: 1 },
      { itemId: itemB, itemName: "Alpha", quantity: 1 },
      { itemId: itemC, itemName: "Alpha", quantity: 1 },
    ]);
    const server = await buildApp(staffA);

    const created = await createBackorder(server, orderId);
    expect(created.statusCode).toBe(200);
    const createdItems = (created.json() as { items: BackorderDto[] }).items;
    expect(createdItems).toHaveLength(3);
    expect(createdItems.map((item) => item.itemName)).toEqual(["Alpha", "Alpha", "Zeta"]);
    const alphaIds = createdItems
      .filter((item) => item.itemName === "Alpha")
      .map((item) => item.id)
      .sort();
    expect(createdItems.slice(0, 2).map((item) => item.id)).toEqual(alphaIds);

    const zeta = createdItems.find((item) => item.itemName === "Zeta")!;
    const cancelledResponse = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/backorders/${zeta.id}/cancel`,
    });
    expect(cancelledResponse.statusCode).toBe(200);

    const all = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/backorders` });
    expect(all.statusCode).toBe(200);
    const allItems = (all.json() as { items: BackorderDto[] }).items;
    expect(allItems).toHaveLength(3);
    expect(allItems.map((item) => item.itemName)).toEqual(["Alpha", "Alpha", "Zeta"]);
    expect(allItems.find((item) => item.id === zeta.id)?.status).toBe("CANCELLED");

    const open = await server.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/backorders?status=OPEN`,
    });
    expect(open.statusCode).toBe(200);
    const openItems = (open.json() as { items: BackorderDto[] }).items;
    expect(openItems).toHaveLength(2);
    expect(openItems.every((item) => item.status === "OPEN")).toBe(true);

    const cancelled = await server.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/backorders?status=CANCELLED`,
    });
    expect(cancelled.statusCode).toBe(200);
    expect((cancelled.json() as { items: BackorderDto[] }).items).toEqual([
      expect.objectContaining({ id: zeta.id, status: "CANCELLED" }),
    ]);

    const invalidStatus = await server.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/backorders?status=UNKNOWN`,
    });
    expect(invalidStatus.statusCode).toBe(400);
    expect(invalidStatus.json().error).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("cancels an OPEN backorder, rejects repeat cancels and allows a new OPEN row", async () => {
    const orderId = await insertOrder(tenantA, customerA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);
    const server = await buildApp(staffA);

    const created = await createBackorder(server, orderId);
    expect(created.statusCode).toBe(200);
    const backorderId = (created.json() as { items: BackorderDto[] }).items[0]!.id;

    const cancelled = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/backorders/${backorderId}/cancel`,
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({
      id: backorderId,
      orderId,
      itemId: itemA,
      status: "CANCELLED",
    });
    expect(audits.at(-1)).toEqual({
      tenantId: tenantA,
      actorUserId: staffA.userId,
      action: "order.backorder.cancel",
      entity: "order",
      entityId: orderId,
      data: { orderId, backorderId, itemId: itemA },
    });

    const secondCancel = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/backorders/${backorderId}/cancel`,
    });
    expect(secondCancel.statusCode).toBe(409);
    expect(secondCancel.json().error).toMatchObject({ code: "CONFLICT" });
    expect(audits).toHaveLength(2);

    const recreated = await createBackorder(server, orderId);
    expect(recreated.statusCode).toBe(200);
    const recreatedItems = (recreated.json() as { items: BackorderDto[] }).items;
    expect(recreatedItems).toHaveLength(1);
    expect(recreatedItems[0]?.id).not.toBe(backorderId);
    expect(recreatedItems[0]?.status).toBe("OPEN");

    const { rows } = await pool.query<{ status: string }>(
      `select status from orders.backorder
        where tenant_id = $1 and order_id = $2
        order by status asc`,
      [tenantA, orderId],
    );
    expect(rows.map((row) => row.status)).toEqual(["CANCELLED", "OPEN"]);
  });

  it("rejects cancelling a FULFILLED backorder and lists it by status", async () => {
    const orderId = await insertOrder(tenantA, customerA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 1 },
    ]);
    const server = await buildApp(staffA);
    const created = await createBackorder(server, orderId);
    expect(created.statusCode).toBe(200);
    const backorderId = (created.json() as { items: BackorderDto[] }).items[0]!.id;

    await pool.query(
      `update orders.backorder set status = 'FULFILLED', updated_at = now()
        where tenant_id = $1 and id = $2`,
      [tenantA, backorderId],
    );

    const listed = await server.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/backorders?status=FULFILLED`,
    });
    expect(listed.statusCode).toBe(200);
    expect((listed.json() as { items: BackorderDto[] }).items).toEqual([
      expect.objectContaining({ id: backorderId, status: "FULFILLED" }),
    ]);

    const cancel = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/backorders/${backorderId}/cancel`,
    });
    expect(cancel.statusCode).toBe(409);
    expect(cancel.json().error).toMatchObject({ code: "CONFLICT" });
    expect(audits).toHaveLength(1);
  });

  it("enforces authentication, permissions and customer visibility", async () => {
    const orderId = await insertOrder(tenantA, customerA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);
    const otherCustomerOrderId = await insertOrder(tenantA, customerB, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);
    const otherTenantOrderId = await insertOrder(tenantB, customerA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);
    const server = await buildApp(staffA);
    const created = await createBackorder(server, orderId);
    expect(created.statusCode).toBe(200);
    const backorderId = (created.json() as { items: BackorderDto[] }).items[0]!.id;

    server.setPrincipal(readOnlyStaff);
    expect(
      (await server.inject({ method: "POST", url: `/api/v1/orders/${orderId}/backorder` })).statusCode,
    ).toBe(403);
    expect(
      (
        await server.inject({
          method: "POST",
          url: `/api/v1/orders/${orderId}/backorders/${backorderId}/cancel`,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/backorders` })).statusCode,
    ).toBe(200);

    server.setPrincipal(writeOnlyStaff);
    expect(
      (await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/backorders` })).statusCode,
    ).toBe(403);

    server.setPrincipal(customerAPrincipal);
    expect(
      (await server.inject({ method: "POST", url: `/api/v1/orders/${orderId}/backorder` })).statusCode,
    ).toBe(403);
    const ownList = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/backorders` });
    expect(ownList.statusCode).toBe(200);
    expect((ownList.json() as { items: BackorderDto[] }).items).toHaveLength(1);
    expect(
      (
        await server.inject({
          method: "GET",
          url: `/api/v1/orders/${otherCustomerOrderId}/backorders`,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await server.inject({ method: "GET", url: `/api/v1/orders/${otherTenantOrderId}/backorders` })).statusCode,
    ).toBe(404);

    server.setPrincipal(customerBPrincipal);
    expect(
      (await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/backorders` })).statusCode,
    ).toBe(404);

    server.setPrincipal(unboundCustomer);
    expect(
      (await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/backorders` })).statusCode,
    ).toBe(403);

    server.setPrincipal(null);
    expect(
      (await server.inject({ method: "POST", url: `/api/v1/orders/${orderId}/backorder` })).statusCode,
    ).toBe(401);
    expect(
      (await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/backorders` })).statusCode,
    ).toBe(401);
    expect(
      (
        await server.inject({
          method: "POST",
          url: `/api/v1/orders/${orderId}/backorders/${backorderId}/cancel`,
        })
      ).statusCode,
    ).toBe(401);
  });
});
