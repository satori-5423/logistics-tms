import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import type {
  AppConfig,
  ModuleContext,
  Permission,
  Ports,
  Principal,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerInboundRoutes } from "./routes.ts";
import { createTestPool, deleteTenantData, prepareInboundDatabase } from "./test-database.ts";

const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const pool = createTestPool();
const tenants: string[] = [];

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

const databaseReady = await prepareInboundDatabase(pool);

const config: AppConfig = {
  nodeEnv: "test",
  apiPort: 0,
  databaseUrl: "",
  jwtSecret: "test-secret",
  defaultTenantId: "00000000-0000-0000-0000-000000000001",
  defaultTenantSlug: "demo",
  corsOrigins: [],
  publicTrackingEnabled: false,
};

interface OrderPortCall {
  tenantId: string;
  customerId: string;
  limit: number | undefined;
}

interface Fixture {
  tenantId: string;
  warehouseId: string;
  otherWarehouseId: string;
  items: {
    widget: string;
    gadget: string;
    unnamed: string;
  };
  customers: {
    primary: string;
    secondary: string;
    empty: string;
  };
  orderIds: {
    primaryOne: string;
    primaryTwo: string;
    secondaryOne: string;
  };
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    otherWarehouseId: randomUUID(),
    items: { widget: randomUUID(), gadget: randomUUID(), unnamed: randomUUID() },
    customers: { primary: randomUUID(), secondary: randomUUID(), empty: randomUUID() },
    orderIds: { primaryOne: randomUUID(), primaryTwo: randomUUID(), secondaryOne: randomUUID() },
  };
}

function createContext(
  fixtures: Fixture[],
  calls: OrderPortCall[],
  omitOrderLookup = false,
): ModuleContext {
  const mdm = {
    getWarehouse: async (tenantId: string, warehouseId: string) =>
      fixtures.some(
        (entry) =>
          entry.tenantId === tenantId &&
          (entry.warehouseId === warehouseId || entry.otherWarehouseId === warehouseId),
      )
        ? {
            id: warehouseId,
            code: "WH-TEST",
            name: "Test warehouse",
            city: null,
            address: null,
            active: true,
            createdAt: "2026-12-09T00:00:00.000Z",
          }
        : null,
    itemNames: async (tenantId: string, itemIds: string[]) => {
      const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
      const names = new Map<string, string>();
      if (!fixture) return names;
      if (itemIds.includes(fixture.items.widget)) names.set(fixture.items.widget, "Widget");
      if (itemIds.includes(fixture.items.gadget)) names.set(fixture.items.gadget, "Gadget");
      return names;
    },
    getCustomer: async () => null,
  } as unknown as Ports["mdm"];
  const orders = omitOrderLookup
    ? {}
    : {
        listCustomerOrderIds: async (
          tenantId: string,
          customerId: string,
          limit?: number,
        ) => {
          calls.push({ tenantId, customerId, limit });
          const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
          if (!fixture) return [];
          if (customerId === fixture.customers.primary) {
            return [fixture.orderIds.primaryOne, fixture.orderIds.primaryTwo];
          }
          if (customerId === fixture.customers.secondary) {
            return [fixture.orderIds.secondaryOne];
          }
          return [];
        },
      };
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-16T04:00:00.000Z") },
    config,
    ports: { mdm, orders, audit, outbound: {}, tracking: {} } as unknown as Ports,
  };
}

async function buildApp(
  fixtures: Fixture[],
  tenantId: string,
  options: {
    customerId?: string;
    permissions?: Permission[];
    roles?: Principal["roles"];
    authenticated?: boolean;
    omitOrderLookup?: boolean;
    calls?: OrderPortCall[];
  } = {},
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const authenticated = options.authenticated ?? true;
  const calls = options.calls ?? [];
  const principal: Principal = {
    userId,
    tenantId,
    username: options.customerId ? "customer" : "staff-user",
    roles: options.roles ?? (options.customerId ? ["customer"] : ["warehouse"]),
    permissions: options.permissions ?? [],
    ...(options.customerId ? { customerId: options.customerId } : {}),
  };
  app.addHook("onRequest", async (request) => {
    request.principal = authenticated ? principal : null;
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      reply.status(error.status).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
      return;
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    const message = error instanceof Error ? error.message : "unknown error";
    reply.status(status).send({
      error: { code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL", message },
    });
  });
  registerInboundRoutes(app, createContext(fixtures, calls, options.omitOrderLookup ?? false));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function insertStock(input: {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  batch: string;
  qtyOnHand?: number;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      input.tenantId,
      input.warehouseId,
      input.itemId,
      input.batch,
      input.qtyOnHand ?? 100,
    ],
  );
  return id;
}

async function insertAllocation(input: {
  tenantId: string;
  orderId: string;
  stockId: string;
  quantity: number;
}): Promise<void> {
  await pool.query(
    `insert into inbound.allocation (id, tenant_id, order_id, stock_id, quantity)
     values ($1, $2, $3, $4, $5)`,
    [randomUUID(), input.tenantId, input.orderId, input.stockId, input.quantity],
  );
}

function customerStock(app: App) {
  return app.inject({ method: "GET", url: "/api/v1/customer/stock" });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("customer stock visibility", () => {
  it("returns only allocated quantities for the caller's own orders", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const fixtures = [fixture, other];

    const stock1 = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.items.widget,
      batch: "B1",
    });
    const stock2 = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.items.gadget,
      batch: "B2",
    });
    const stock3 = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      itemId: fixture.items.widget,
      batch: "",
    });
    const stock4 = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.items.unnamed,
      batch: "B3",
    });
    const stock5 = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.items.widget,
      batch: "B0",
    });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.items.gadget,
      batch: "NO-ALLOC",
    });
    const foreignStock = await insertStock({
      tenantId: other.tenantId,
      warehouseId: other.warehouseId,
      itemId: other.items.widget,
      batch: "FOREIGN",
    });

    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryOne,
      stockId: stock1,
      quantity: 2,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryOne,
      stockId: stock1,
      quantity: 3,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryOne,
      stockId: stock2,
      quantity: 4,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryTwo,
      stockId: stock1,
      quantity: 7,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryTwo,
      stockId: stock3,
      quantity: 1,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryOne,
      stockId: stock4,
      quantity: 6,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.secondaryOne,
      stockId: stock1,
      quantity: 100,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryOne,
      stockId: stock5,
      quantity: 5,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryOne,
      stockId: stock5,
      quantity: -5,
    });
    await insertAllocation({
      tenantId: fixture.tenantId,
      orderId: fixture.orderIds.primaryTwo,
      stockId: stock5,
      quantity: -3,
    });
    await insertAllocation({
      tenantId: other.tenantId,
      orderId: other.orderIds.primaryOne,
      stockId: foreignStock,
      quantity: 9,
    });

    const calls: OrderPortCall[] = [];
    const primaryApp = await buildApp(fixtures, fixture.tenantId, {
      customerId: fixture.customers.primary,
      calls,
    });
    const secondaryApp = await buildApp(fixtures, fixture.tenantId, {
      customerId: fixture.customers.secondary,
    });
    const foreignApp = await buildApp(fixtures, other.tenantId, {
      customerId: other.customers.primary,
    });
    try {
      const response = await customerStock(primaryApp);
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(calls).toEqual([
        {
          tenantId: fixture.tenantId,
          customerId: fixture.customers.primary,
          limit: 500,
        },
      ]);
      expect(body.items).toHaveLength(5);
      for (const item of body.items) {
        expect(Object.keys(item).sort()).toEqual(
          ["allocatedQuantity", "batch", "itemId", "itemName", "orderId", "warehouseId"].sort(),
        );
        expect(item).not.toHaveProperty("qtyOnHand");
      }
      const sorted = [...body.items].sort(
        (x: { warehouseId: string; itemId: string; batch: string; orderId: string }, y: typeof x) =>
          x.warehouseId.localeCompare(y.warehouseId) ||
          x.itemId.localeCompare(y.itemId) ||
          x.batch.localeCompare(y.batch) ||
          x.orderId.localeCompare(y.orderId),
      );
      expect(body.items).toEqual(sorted);
      expect(body.items).toEqual(
        expect.arrayContaining([
          {
            orderId: fixture.orderIds.primaryOne,
            itemId: fixture.items.widget,
            itemName: "Widget",
            warehouseId: fixture.warehouseId,
            batch: "B1",
            allocatedQuantity: 5,
          },
          {
            orderId: fixture.orderIds.primaryOne,
            itemId: fixture.items.gadget,
            itemName: "Gadget",
            warehouseId: fixture.warehouseId,
            batch: "B2",
            allocatedQuantity: 4,
          },
          {
            orderId: fixture.orderIds.primaryTwo,
            itemId: fixture.items.widget,
            itemName: "Widget",
            warehouseId: fixture.warehouseId,
            batch: "B1",
            allocatedQuantity: 7,
          },
          {
            orderId: fixture.orderIds.primaryTwo,
            itemId: fixture.items.widget,
            itemName: "Widget",
            warehouseId: fixture.otherWarehouseId,
            batch: "",
            allocatedQuantity: 1,
          },
          {
            orderId: fixture.orderIds.primaryOne,
            itemId: fixture.items.unnamed,
            itemName: null,
            warehouseId: fixture.warehouseId,
            batch: "B3",
            allocatedQuantity: 6,
          },
        ]),
      );

      const secondary = (await customerStock(secondaryApp)).json();
      expect(secondary.items).toEqual([
        {
          orderId: fixture.orderIds.secondaryOne,
          itemId: fixture.items.widget,
          itemName: "Widget",
          warehouseId: fixture.warehouseId,
          batch: "B1",
          allocatedQuantity: 100,
        },
      ]);

      const foreign = (await customerStock(foreignApp)).json();
      expect(foreign.items).toEqual([
        {
          orderId: other.orderIds.primaryOne,
          itemId: other.items.widget,
          itemName: "Widget",
          warehouseId: other.warehouseId,
          batch: "FOREIGN",
          allocatedQuantity: 9,
        },
      ]);
    } finally {
      await primaryApp.close();
      await secondaryApp.close();
      await foreignApp.close();
    }
  });

  it("returns empty items for customers without orders or a missing order lookup", async () => {
    const fixture = newFixture();
    const calls: OrderPortCall[] = [];
    const app = await buildApp([fixture], fixture.tenantId, {
      customerId: fixture.customers.empty,
      calls,
    });
    const noLookup = await buildApp([fixture], fixture.tenantId, {
      customerId: fixture.customers.primary,
      omitOrderLookup: true,
    });
    try {
      const empty = await customerStock(app);
      expect(empty.statusCode).toBe(200);
      expect(empty.json()).toEqual({ items: [] });
      expect(calls).toEqual([
        { tenantId: fixture.tenantId, customerId: fixture.customers.empty, limit: 500 },
      ]);

      const missing = await customerStock(noLookup);
      expect(missing.statusCode).toBe(200);
      expect(missing.json()).toEqual({ items: [] });
    } finally {
      await app.close();
      await noLookup.close();
    }
  });

  it("rejects unauthenticated callers and principals without a customer id", async () => {
    const fixture = newFixture();
    const customerApp = await buildApp([fixture], fixture.tenantId, {
      customerId: fixture.customers.primary,
    });
    const unauthenticated = await buildApp([fixture], fixture.tenantId, {
      customerId: fixture.customers.primary,
      authenticated: false,
    });
    const staff = await buildApp([fixture], fixture.tenantId, {
      permissions: ["warehouse:read"],
      roles: ["warehouse"],
    });
    const platformAdmin = await buildApp([fixture], fixture.tenantId, {
      permissions: ["platform:admin"],
      roles: ["admin"],
    });
    try {
      expect((await customerStock(customerApp)).statusCode).toBe(200);
      expect((await customerStock(unauthenticated)).statusCode).toBe(401);
      expect((await customerStock(staff)).statusCode).toBe(403);
      expect((await customerStock(platformAdmin)).statusCode).toBe(403);
    } finally {
      await customerApp.close();
      await unauthenticated.close();
      await staff.close();
      await platformAdmin.close();
    }
  });
});
