import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { ModuleContext, StockLineInput } from "@logistics/contracts";
import { createOrderEventHandlers } from "./events.ts";
import {
  createTestContext,
  createTestPool,
  deleteTenantData,
  prepareOrdersDatabase,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareOrdersDatabase(pool);

const now = "2026-12-16T00:00:00.000Z";

describe.skipIf(!databaseReady)("stock.received backorder fulfilment", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerId = randomUUID();
  const warehouseA = randomUUID();
  const warehouseB = randomUUID();
  const itemA = randomUUID();
  const itemB = randomUUID();

  let stockLevels = new Map<string, number>();
  let allocateCalls: Array<{ orderId: string; warehouseId: string; lines: StockLineInput[] }> = [];
  let publishedEvents: Array<{ name: string; payload: unknown }> = [];

  afterEach(async () => {
    await deleteTenantData(pool, [tenantA, tenantB]);
    stockLevels = new Map();
    allocateCalls = [];
    publishedEvents = [];
  });

  afterAll(async () => {
    if (databaseReady) await pool.end();
  });

  function stockKey(warehouseId: string, itemId: string): string {
    return `${warehouseId}:${itemId}`;
  }

  function buildContext(): ModuleContext {
    return createTestContext({
      db: pool,
      defaultTenantId: tenantA,
      events: {
        publish: async (_db, event) => {
          publishedEvents.push({ name: event.name, payload: event.payload });
        },
      },
      clock: { now: () => new Date(now) },
      ports: {
        mdm: {
          customerNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, "Customer"])),
          warehouseNames: async (_tenantId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, "Warehouse"])),
        },
        stock: {
          checkAvailability: async (
            _tenantId: string,
            warehouseId: string,
            lines: StockLineInput[],
          ) => {
            const requested = new Map<string, number>();
            for (const line of lines) {
              requested.set(line.itemId, (requested.get(line.itemId) ?? 0) + line.quantity);
            }
            const shortages = [];
            for (const [itemId, quantity] of requested) {
              const available = stockLevels.get(stockKey(warehouseId, itemId)) ?? 0;
              if (available < quantity) {
                shortages.push({ itemId, requested: quantity, available });
              }
            }
            return { ok: shortages.length === 0, shortages };
          },
          allocate: async (
            _tenantId: string,
            orderId: string,
            warehouseId: string,
            lines: StockLineInput[],
          ) => {
            allocateCalls.push({ orderId, warehouseId, lines });
            for (const line of lines) {
              const key = stockKey(warehouseId, line.itemId);
              stockLevels.set(key, (stockLevels.get(key) ?? 0) - line.quantity);
            }
          },
          release: async () => undefined,
          commit: async () => undefined,
        },
      },
    });
  }

  async function seedOrder(options: {
    tenantId?: string;
    warehouseId?: string;
    status?: string;
    priority?: number;
    requestedDate?: string | null;
    createdAt?: string;
    lines: Array<{ itemId: string; quantity: number }>;
  }): Promise<string> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status, priority, requested_date, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        orderId,
        options.tenantId ?? tenantA,
        `ORD-${orderId}`,
        customerId,
        options.warehouseId ?? warehouseA,
        options.status ?? "CREATED",
        options.priority ?? 0,
        options.requestedDate ?? null,
        options.createdAt ?? now,
      ],
    );
    for (const line of options.lines) {
      await pool.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity)
         values ($1, $2, $3, $4, $5)`,
        [randomUUID(), orderId, line.itemId, `Item ${line.itemId.slice(0, 4)}`, line.quantity],
      );
    }
    return orderId;
  }

  async function seedBackorder(
    tenantId: string,
    orderId: string,
    itemId: string,
    status: "OPEN" | "CANCELLED" | "FULFILLED" = "OPEN",
  ): Promise<string> {
    const backorderId = randomUUID();
    await pool.query(
      `insert into orders.backorder
         (id, tenant_id, order_id, item_id, item_name, requested, available, shortfall, status)
       values ($1, $2, $3, $4, $5, 1, 0, 1, $6)`,
      [backorderId, tenantId, orderId, itemId, `Item ${itemId.slice(0, 4)}`, status],
    );
    return backorderId;
  }

  async function orderStatus(orderId: string): Promise<string | undefined> {
    const { rows } = await pool.query<{ status: string }>(
      `select status from orders.sales_order where id = $1`,
      [orderId],
    );
    return rows[0]?.status;
  }

  async function backorderStatus(backorderId: string): Promise<string | undefined> {
    const { rows } = await pool.query<{ status: string }>(
      `select status from orders.backorder where id = $1`,
      [backorderId],
    );
    return rows[0]?.status;
  }

  async function emitStockReceived(
    ctx: ModuleContext,
    tenantId: string,
    warehouseId: string,
    itemId: string,
  ): Promise<void> {
    const handler = createOrderEventHandlers(ctx)["stock.received"]!;
    await handler(
      {
        id: randomUUID(),
        name: "stock.received",
        version: 1,
        tenantId,
        occurredAt: now,
        payload: { warehouseId, itemId, quantity: 1 },
      },
      ctx,
    );
  }

  it("allocates and fulfils matching orders by priority and requested date", async () => {
    const highOrder = await seedOrder({
      priority: 90,
      requestedDate: "2026-01-02",
      createdAt: "2026-01-01T00:00:00.000Z",
      lines: [{ itemId: itemA, quantity: 2 }],
    });
    const earlyOrder = await seedOrder({
      priority: 80,
      requestedDate: "2026-01-01",
      createdAt: "2026-01-03T00:00:00.000Z",
      lines: [{ itemId: itemA, quantity: 2 }],
    });
    const lateOrder = await seedOrder({
      priority: 80,
      requestedDate: "2026-01-02",
      createdAt: "2026-01-01T00:00:00.000Z",
      lines: [{ itemId: itemA, quantity: 2 }],
    });
    const highBackorder = await seedBackorder(tenantA, highOrder, itemA);
    const earlyBackorder = await seedBackorder(tenantA, earlyOrder, itemA);
    const lateBackorder = await seedBackorder(tenantA, lateOrder, itemA);
    stockLevels = new Map([[stockKey(warehouseA, itemA), 4]]);

    const ctx = buildContext();
    await emitStockReceived(ctx, tenantA, warehouseA, itemA);

    expect(allocateCalls.map((call) => call.orderId)).toEqual([highOrder, earlyOrder]);
    expect(await orderStatus(highOrder)).toBe("ALLOCATED");
    expect(await orderStatus(earlyOrder)).toBe("ALLOCATED");
    expect(await orderStatus(lateOrder)).toBe("CREATED");
    expect(await backorderStatus(highBackorder)).toBe("FULFILLED");
    expect(await backorderStatus(earlyBackorder)).toBe("FULFILLED");
    expect(await backorderStatus(lateBackorder)).toBe("OPEN");
    expect(stockLevels.get(stockKey(warehouseA, itemA))).toBe(0);
    expect(publishedEvents.filter((event) => event.name === "order.allocated")).toHaveLength(2);
  });

  it("skips an insufficient order and continues to a later matching order", async () => {
    const bigOrder = await seedOrder({
      priority: 90,
      requestedDate: "2026-01-03",
      lines: [{ itemId: itemA, quantity: 5 }],
    });
    const smallOrder = await seedOrder({
      priority: 50,
      requestedDate: "2026-01-04",
      lines: [{ itemId: itemA, quantity: 2 }],
    });
    const bigBackorder = await seedBackorder(tenantA, bigOrder, itemA);
    const smallBackorder = await seedBackorder(tenantA, smallOrder, itemA);
    stockLevels = new Map([[stockKey(warehouseA, itemA), 3]]);

    const ctx = buildContext();
    await emitStockReceived(ctx, tenantA, warehouseA, itemA);

    expect(allocateCalls.map((call) => call.orderId)).toEqual([smallOrder]);
    expect(await orderStatus(bigOrder)).toBe("CREATED");
    expect(await backorderStatus(bigBackorder)).toBe("OPEN");
    expect(await orderStatus(smallOrder)).toBe("ALLOCATED");
    expect(await backorderStatus(smallBackorder)).toBe("FULFILLED");
    expect(stockLevels.get(stockKey(warehouseA, itemA))).toBe(1);
  });

  it("ignores non-matching orders and keeps CANCELLED backorders unchanged", async () => {
    const matchingOrder = await seedOrder({
      lines: [
        { itemId: itemA, quantity: 1 },
        { itemId: itemB, quantity: 1 },
      ],
    });
    const matchingOpen = await seedBackorder(tenantA, matchingOrder, itemA, "OPEN");
    const matchingCancelled = await seedBackorder(tenantA, matchingOrder, itemB, "CANCELLED");

    const otherWarehouseOrder = await seedOrder({
      warehouseId: warehouseB,
      lines: [{ itemId: itemA, quantity: 1 }],
    });
    const otherWarehouseBackorder = await seedBackorder(tenantA, otherWarehouseOrder, itemA);

    const otherItemOrder = await seedOrder({
      lines: [{ itemId: itemB, quantity: 1 }],
    });
    const otherItemBackorder = await seedBackorder(tenantA, otherItemOrder, itemB);

    const otherTenantOrder = await seedOrder({
      tenantId: tenantB,
      lines: [{ itemId: itemA, quantity: 1 }],
    });
    const otherTenantBackorder = await seedBackorder(tenantB, otherTenantOrder, itemA);

    const noBackorderOrder = await seedOrder({
      lines: [{ itemId: itemA, quantity: 1 }],
    });

    const allocatedOrder = await seedOrder({
      status: "ALLOCATED",
      lines: [{ itemId: itemA, quantity: 1 }],
    });
    const allocatedBackorder = await seedBackorder(tenantA, allocatedOrder, itemA);

    stockLevels = new Map([
      [stockKey(warehouseA, itemA), 10],
      [stockKey(warehouseA, itemB), 10],
      [stockKey(warehouseB, itemA), 10],
    ]);

    const ctx = buildContext();
    await emitStockReceived(ctx, tenantA, warehouseA, itemA);

    expect(allocateCalls.map((call) => call.orderId)).toEqual([matchingOrder]);
    expect(await orderStatus(matchingOrder)).toBe("ALLOCATED");
    expect(await backorderStatus(matchingOpen)).toBe("FULFILLED");
    expect(await backorderStatus(matchingCancelled)).toBe("CANCELLED");

    expect(await orderStatus(otherWarehouseOrder)).toBe("CREATED");
    expect(await backorderStatus(otherWarehouseBackorder)).toBe("OPEN");
    expect(await orderStatus(otherItemOrder)).toBe("CREATED");
    expect(await backorderStatus(otherItemBackorder)).toBe("OPEN");
    expect(await orderStatus(otherTenantOrder)).toBe("CREATED");
    expect(await backorderStatus(otherTenantBackorder)).toBe("OPEN");
    expect(await orderStatus(noBackorderOrder)).toBe("CREATED");
    expect(await orderStatus(allocatedOrder)).toBe("ALLOCATED");
    expect(await backorderStatus(allocatedBackorder)).toBe("OPEN");
  });
});
