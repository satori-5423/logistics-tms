import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Principal, StockLineInput } from "@logistics/contracts";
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

interface BuildAppOptions {
  warehouseMissing?: boolean;
  customerMissing?: boolean;
  carrierMissing?: boolean;
  missingItems?: Set<string>;
  failAt?: "allocate" | "createShipment" | "createWaybill" | "commit";
}

describe.skipIf(!databaseReady)("cross-dock direct ship", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const warehouseId = randomUUID();
  const shipmentId = randomUUID();
  const carrierId = randomUUID();
  const itemA = randomUUID();
  const itemB = randomUUID();

  const staff: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "staff",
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
  const customer: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    customerId: customerA,
  };

  const customerRecord = {
    id: customerA,
    code: "CUS-1",
    name: "Aurora Retail",
    contactName: null,
    contactPhone: null,
    email: null,
    city: "Shanghai",
    createdAt: now,
  };
  const warehouseRecord = {
    id: warehouseId,
    code: "WH-1",
    name: "Shanghai DC",
    city: "Shanghai",
    address: null,
    active: true,
    createdAt: now,
  };
  const carrierRecord = {
    id: carrierId,
    code: "CAR-1",
    name: "Fast Freight",
    mode: "ROAD" as const,
    active: true,
    createdAt: now,
  };

  let app: OrdersTestApp | undefined;
  let receiveCalls: Array<Record<string, unknown>> = [];
  let allocateCalls: Array<{
    tenantId: string;
    orderId: string;
    warehouseId: string;
    lines: StockLineInput[];
  }> = [];
  let commitCalls: Array<{ tenantId: string; orderId: string }> = [];
  let releaseCalls: Array<{ tenantId: string; orderId: string }> = [];
  let shipmentCalls: Array<Record<string, unknown>> = [];
  let dispatchedCalls: Array<{ tenantId: string; shipmentId: string }> = [];
  let waybillCalls: Array<{ tenantId: string; payload: Record<string, unknown> }> = [];
  let auditRecords: Array<Record<string, unknown>> = [];
  let events: Array<{ name: string; payload: unknown }> = [];
  let stockLevels = new Map<string, number>();

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await deleteTenantData(pool, [tenantA, tenantB]);
    receiveCalls = [];
    allocateCalls = [];
    commitCalls = [];
    releaseCalls = [];
    shipmentCalls = [];
    dispatchedCalls = [];
    waybillCalls = [];
    auditRecords = [];
    events = [];
    stockLevels = new Map();
  });

  afterAll(async () => {
    if (databaseReady) await pool.end();
  });

  function stockKey(warehouse: string, itemId: string, batch?: string): string {
    return `${warehouse}|${itemId}|${batch ?? ""}`;
  }

  async function insertOrder(
    options: {
      tenantId?: string;
      customerId?: string;
      status?: string;
      lines?: Array<{ itemId: string; quantity: number; batch?: string; expiryDate?: string }>;
    } = {},
  ): Promise<string> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        orderId,
        options.tenantId ?? tenantA,
        `ORD-${orderId}`,
        options.customerId ?? customerA,
        warehouseId,
        options.status ?? "CREATED",
      ],
    );
    for (const line of options.lines ?? [{ itemId: itemA, quantity: 2 }]) {
      await pool.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity, batch, expiry_date)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          randomUUID(),
          orderId,
          line.itemId,
          `Item ${line.itemId.slice(0, 4)}`,
          line.quantity,
          line.batch ?? null,
          line.expiryDate ?? null,
        ],
      );
    }
    return orderId;
  }

  async function buildApp(options: BuildAppOptions = {}): Promise<OrdersTestApp> {
    if (app) {
      await app.close();
      app = undefined;
    }
    const ctx = createTestContext({
      db: pool,
      defaultTenantId: tenantA,
      events: {
        publish: async (_db, event) => {
          events.push({ name: event.name, payload: event.payload });
        },
      },
      clock: { now: () => new Date(now) },
      ports: {
        mdm: {
          getCustomer: async () => (options.customerMissing ? null : customerRecord),
          getWarehouse: async () => (options.warehouseMissing ? null : warehouseRecord),
          getDefaultCarrier: async () => (options.carrierMissing ? null : carrierRecord),
          getItem: async (_tenantId: string, itemId: string) => {
            if (options.missingItems?.has(itemId)) return null;
            return {
              id: itemId,
              sku: `SKU-${itemId.slice(0, 4)}`,
              name: `Item ${itemId.slice(0, 4)}`,
              unit: "PCS",
              weightKg: 1,
              volumeM3: 0.1,
              batchTracked: false,
              expiryTracked: false,
              dangerousGoods: false,
            };
          },
          customerNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, customerRecord.name])),
          warehouseNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, warehouseRecord.name])),
        },
        stock: {
          receiveStock: async (input: {
            tenantId: string;
            warehouseId: string;
            itemId: string;
            quantity: number;
            batch?: string;
            expiryDate?: string;
          }) => {
            receiveCalls.push(input);
            const key = stockKey(input.warehouseId, input.itemId, input.batch);
            stockLevels.set(key, (stockLevels.get(key) ?? 0) + input.quantity);
            return {
              id: randomUUID(),
              warehouseId: input.warehouseId,
              itemId: input.itemId,
              itemName: `Item ${input.itemId.slice(0, 4)}`,
              batch: input.batch ?? null,
              expiryDate: input.expiryDate ?? null,
              qtyOnHand: input.quantity,
              qtyAllocated: 0,
              qtyAvailable: input.quantity,
            };
          },
          allocate: async (
            tenantId: string,
            orderId: string,
            warehouseId: string,
            lines: StockLineInput[],
          ) => {
            allocateCalls.push({ tenantId, orderId, warehouseId, lines });
            if (options.failAt === "allocate") throw new Error("allocate failed");
          },
          commit: async (tenantId: string, orderId: string) => {
            commitCalls.push({ tenantId, orderId });
            if (options.failAt === "commit") throw new Error("commit failed");
            for (let index = allocateCalls.length - 1; index >= 0; index -= 1) {
              const allocation = allocateCalls[index]!;
              if (allocation.orderId !== orderId) continue;
              for (const line of allocation.lines) {
                const key = stockKey(allocation.warehouseId, line.itemId, line.batch);
                stockLevels.set(key, (stockLevels.get(key) ?? 0) - line.quantity);
              }
              break;
            }
          },
          release: async (tenantId: string, orderId: string) => {
            releaseCalls.push({ tenantId, orderId });
          },
        },
        outbound: {
          createShipment: async (input: Record<string, unknown>) => {
            shipmentCalls.push(input);
            if (options.failAt === "createShipment") throw new Error("create shipment failed");
            return { id: shipmentId };
          },
          markDispatched: async (tenantId: string, id: string) => {
            dispatchedCalls.push({ tenantId, shipmentId: id });
          },
        },
        transport: {
          createWaybill: async (input: { tenantId: string; payload: Record<string, unknown> }) => {
            waybillCalls.push(input);
            if (options.failAt === "createWaybill") throw new Error("create waybill failed");
            return { waybillNo: `WB-CROSS-${waybillCalls.length}` };
          },
        },
        audit: {
          record: async (input: Record<string, unknown>) => {
            auditRecords.push(input);
          },
        },
      },
    });
    app = await createOrdersTestApp(ctx, staff);
    return app;
  }

  async function crossDock(server: OrdersTestApp, orderId: string, lines: unknown[]) {
    return server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/cross-dock`,
      payload: { lines },
    });
  }

  function expectNoSideEffects(): void {
    expect(receiveCalls).toHaveLength(0);
    expect(allocateCalls).toHaveLength(0);
    expect(commitCalls).toHaveLength(0);
    expect(releaseCalls).toHaveLength(0);
    expect(shipmentCalls).toHaveLength(0);
    expect(dispatchedCalls).toHaveLength(0);
    expect(waybillCalls).toHaveLength(0);
    expect(auditRecords).toHaveLength(0);
    expect(events).toHaveLength(0);
  }

  async function orderStatus(orderId: string): Promise<string | undefined> {
    const { rows } = await pool.query<{ status: string; waybill_no: string | null }>(
      `select status, waybill_no from orders.sales_order where id = $1`,
      [orderId],
    );
    return rows[0]?.status;
  }

  async function revisionCount(orderId: string): Promise<number> {
    const { rows } = await pool.query<{ total: number }>(
      `select count(*)::int as total from orders.order_revision where order_id = $1`,
      [orderId],
    );
    return Number(rows[0]?.total ?? 0);
  }

  it("ships an order directly from cross-docked stock and records audit/events/revision", async () => {
    const orderId = await insertOrder({ lines: [{ itemId: itemA, quantity: 2 }] });
    const server = await buildApp();

    const response = await crossDock(server, orderId, [{ itemId: itemA, quantity: 2 }]);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: orderId,
      status: "SHIPPED",
      waybillNo: "WB-CROSS-1",
      reference: `ORD-${orderId}`,
    });

    expect(receiveCalls).toEqual([
      { tenantId: tenantA, warehouseId, itemId: itemA, quantity: 2 },
    ]);
    expect(allocateCalls).toEqual([
      {
        tenantId: tenantA,
        orderId,
        warehouseId,
        lines: [{ itemId: itemA, quantity: 2 }],
      },
    ]);
    expect(commitCalls).toEqual([{ tenantId: tenantA, orderId }]);
    expect(releaseCalls).toEqual([]);
    expect(stockLevels.get(stockKey(warehouseId, itemA))).toBe(0);

    expect(shipmentCalls).toEqual([
      { tenantId: tenantA, orderId, warehouseId },
    ]);
    expect(dispatchedCalls).toEqual([{ tenantId: tenantA, shipmentId }]);
    expect(waybillCalls).toHaveLength(1);
    expect(waybillCalls[0]).toMatchObject({
      tenantId: tenantA,
      payload: {
        orderId,
        customerId: customerA,
        originCity: "Shanghai",
        destinationCity: "Shanghai",
        carrierId,
        carrierName: "Fast Freight",
        dangerousGoods: false,
      },
    });

    expect(events).toEqual([
      {
        name: "order.shipped",
        payload: {
          orderId,
          reference: `ORD-${orderId}`,
          shipmentId,
          waybillNo: "WB-CROSS-1",
        },
      },
    ]);
    expect(await orderStatus(orderId)).toBe("SHIPPED");
    expect(await revisionCount(orderId)).toBe(1);
    expect(auditRecords).toEqual([
      {
        tenantId: tenantA,
        actorUserId: staff.userId,
        action: "order.cross_dock",
        entity: "order",
        entityId: orderId,
        data: { orderId, waybillNo: "WB-CROSS-1" },
      },
    ]);

    const second = await crossDock(server, orderId, [{ itemId: itemA, quantity: 2 }]);
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toMatchObject({ code: "CONFLICT" });
    expect(receiveCalls).toHaveLength(1);
    expect(allocateCalls).toHaveLength(1);
    expect(shipmentCalls).toHaveLength(1);
    expect(waybillCalls).toHaveLength(1);
  });

  it("matches batches and aggregates duplicate arrival lines", async () => {
    const orderId = await insertOrder({
      lines: [{ itemId: itemA, quantity: 2, batch: "B1", expiryDate: "2026-06-30" }],
    });
    const server = await buildApp();

    const response = await crossDock(server, orderId, [
      { itemId: itemA, quantity: 1, batch: " B1 ", expiryDate: "2026-06-30" },
      { itemId: itemA, quantity: 1, batch: "B1", expiryDate: "2026-06-30" },
    ]);
    expect(response.statusCode).toBe(200);
    expect(receiveCalls).toHaveLength(1);
    expect(receiveCalls[0]).toMatchObject({
      tenantId: tenantA,
      warehouseId,
      itemId: itemA,
      quantity: 2,
      batch: "B1",
      expiryDate: "2026-06-30",
    });
    expect(allocateCalls[0]?.lines).toEqual([
      { itemId: itemA, quantity: 2, batch: "B1", expiryDate: "2026-06-30" },
    ]);
    expect(stockLevels.get(stockKey(warehouseId, itemA, "B1"))).toBe(0);
  });

  it("returns 422 with required/provided details for mismatched lines and no side effects", async () => {
    const shortOrder = await insertOrder({ lines: [{ itemId: itemA, quantity: 3 }] });
    const extraOrder = await insertOrder({ lines: [{ itemId: itemA, quantity: 1 }] });
    const batchOrder = await insertOrder({
      lines: [{ itemId: itemA, quantity: 2, batch: "B1" }],
    });
    const server = await buildApp();

    const short = await crossDock(server, shortOrder, [{ itemId: itemA, quantity: 2 }]);
    expect(short.statusCode).toBe(422);
    expect(short.json().error).toMatchObject({
      code: "UNPROCESSABLE",
      details: {
        required: [{ itemId: itemA, batch: "", quantity: 3 }],
        provided: [{ itemId: itemA, batch: "", quantity: 2 }],
      },
    });

    const extra = await crossDock(server, extraOrder, [
      { itemId: itemA, quantity: 1 },
      { itemId: itemB, quantity: 1 },
    ]);
    expect(extra.statusCode).toBe(422);
    expect(extra.json().error).toMatchObject({ code: "UNPROCESSABLE" });
    expect(extra.json().error.details.required).toHaveLength(1);
    expect(extra.json().error.details.provided).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ itemId: itemA, batch: "", quantity: 1 }),
        expect.objectContaining({ itemId: itemB, batch: "", quantity: 1 }),
      ]),
    );

    const wrongBatch = await crossDock(server, batchOrder, [
      { itemId: itemA, quantity: 2, batch: "B2" },
    ]);
    expect(wrongBatch.statusCode).toBe(422);
    expect(wrongBatch.json().error).toMatchObject({
      code: "UNPROCESSABLE",
      details: {
        required: [{ itemId: itemA, batch: "B1", quantity: 2 }],
        provided: [{ itemId: itemA, batch: "B2", quantity: 2 }],
      },
    });

    expectNoSideEffects();
    expect(await orderStatus(shortOrder)).toBe("CREATED");
    expect(await orderStatus(extraOrder)).toBe("CREATED");
    expect(await orderStatus(batchOrder)).toBe("CREATED");
    expect(await revisionCount(shortOrder)).toBe(0);
  });

  it("validates strict bodies and conflicting duplicate expiry dates", async () => {
    const orderId = await insertOrder({ lines: [{ itemId: itemA, quantity: 2 }] });
    const server = await buildApp();

    const extraRoot = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/cross-dock`,
      payload: { lines: [{ itemId: itemA, quantity: 2 }], extra: true },
    });
    expect(extraRoot.statusCode).toBe(400);
    expect(extraRoot.json().error).toMatchObject({ code: "VALIDATION_FAILED" });

    const extraLine = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/cross-dock`,
      payload: { lines: [{ itemId: itemA, quantity: 2, extra: true }] },
    });
    expect(extraLine.statusCode).toBe(400);
    expect(extraLine.json().error).toMatchObject({ code: "VALIDATION_FAILED" });

    const conflictingExpiry = await crossDock(server, orderId, [
      { itemId: itemA, quantity: 1, expiryDate: "2026-06-30" },
      { itemId: itemA, quantity: 1, expiryDate: "2026-07-01" },
    ]);
    expect(conflictingExpiry.statusCode).toBe(400);
    expect(conflictingExpiry.json().error).toMatchObject({ code: "VALIDATION_FAILED" });

    expectNoSideEffects();
    expect(await orderStatus(orderId)).toBe("CREATED");
  });

  it("returns 409 when the order is not CREATED", async () => {
    const server = await buildApp();
    for (const status of ["DRAFT", "PENDING_APPROVAL", "ALLOCATED", "SHIPPED", "DELIVERED", "CANCELLED"]) {
      const orderId = await insertOrder({ status, lines: [{ itemId: itemA, quantity: 1 }] });
      const response = await crossDock(server, orderId, [{ itemId: itemA, quantity: 1 }]);
      expect(response.statusCode, status).toBe(409);
      expect(response.json().error).toMatchObject({ code: "CONFLICT" });
    }
    expectNoSideEffects();
  });

  it("returns 404 for unknown, cross-tenant, malformed orders and missing items", async () => {
    const orderId = await insertOrder({ lines: [{ itemId: itemA, quantity: 1 }] });
    const otherTenantOrderId = await insertOrder({
      tenantId: tenantB,
      customerId: customerB,
      lines: [{ itemId: itemA, quantity: 1 }],
    });
    const server = await buildApp({ missingItems: new Set([itemB]) });

    const responses = await Promise.all([
      crossDock(server, randomUUID(), [{ itemId: itemA, quantity: 1 }]),
      crossDock(server, otherTenantOrderId, [{ itemId: itemA, quantity: 1 }]),
      crossDock(server, "not-a-uuid", [{ itemId: itemA, quantity: 1 }]),
      crossDock(server, orderId, [{ itemId: itemB, quantity: 1 }]),
    ]);
    for (const response of responses) {
      expect(response.statusCode).toBe(404);
      expect(response.json().error).toMatchObject({ code: "NOT_FOUND" });
    }
    expectNoSideEffects();
    expect(await orderStatus(orderId)).toBe("CREATED");
  });

  it("enforces authentication and permissions", async () => {
    const orderId = await insertOrder({ lines: [{ itemId: itemA, quantity: 1 }] });
    const server = await buildApp();

    server.setPrincipal(readOnlyStaff);
    expect(
      (await crossDock(server, orderId, [{ itemId: itemA, quantity: 1 }])).statusCode,
    ).toBe(403);

    server.setPrincipal(customer);
    expect(
      (await crossDock(server, orderId, [{ itemId: itemA, quantity: 1 }])).statusCode,
    ).toBe(403);

    server.setPrincipal(null);
    expect(
      (await crossDock(server, orderId, [{ itemId: itemA, quantity: 1 }])).statusCode,
    ).toBe(401);

    expectNoSideEffects();
  });

  it("keeps ship master-data error semantics without side effects", async () => {
    const orderId = await insertOrder({ lines: [{ itemId: itemA, quantity: 1 }] });
    const cases: Array<[BuildAppOptions, number, string]> = [
      [{ warehouseMissing: true }, 404, "warehouse not found"],
      [{ customerMissing: true }, 404, "customer not found"],
      [{ carrierMissing: true }, 422, "no active carrier configured"],
    ];
    for (const [options, status, message] of cases) {
      const server = await buildApp(options);
      const response = await crossDock(server, orderId, [{ itemId: itemA, quantity: 1 }]);
      expect(response.statusCode).toBe(status);
      expect(response.json().error).toMatchObject({
        message,
        code: status === 404 ? "NOT_FOUND" : "UNPROCESSABLE",
      });
    }
    expectNoSideEffects();
    expect(await orderStatus(orderId)).toBe("CREATED");
  });

  it("releases the allocation when a later dispatch step fails", async () => {
    const orderId = await insertOrder({ lines: [{ itemId: itemA, quantity: 2 }] });
    const server = await buildApp({ failAt: "createWaybill" });

    const response = await crossDock(server, orderId, [{ itemId: itemA, quantity: 2 }]);
    expect(response.statusCode).toBe(500);
    expect(receiveCalls).toHaveLength(1);
    expect(allocateCalls).toHaveLength(1);
    expect(shipmentCalls).toHaveLength(1);
    expect(releaseCalls).toEqual([{ tenantId: tenantA, orderId }]);
    expect(await orderStatus(orderId)).toBe("CREATED");
    expect(await revisionCount(orderId)).toBe(0);
    expect(events).toHaveLength(0);
    expect(auditRecords).toHaveLength(0);
  });

  it("releases best-effort when allocation itself fails", async () => {
    const orderId = await insertOrder({ lines: [{ itemId: itemA, quantity: 2 }] });
    const server = await buildApp({ failAt: "allocate" });

    const response = await crossDock(server, orderId, [{ itemId: itemA, quantity: 2 }]);
    expect(response.statusCode).toBe(500);
    expect(receiveCalls).toHaveLength(1);
    expect(allocateCalls).toHaveLength(1);
    expect(releaseCalls).toEqual([{ tenantId: tenantA, orderId }]);
    expect(shipmentCalls).toHaveLength(0);
    expect(waybillCalls).toHaveLength(0);
    expect(await orderStatus(orderId)).toBe("CREATED");
    expect(auditRecords).toHaveLength(0);
  });
});
