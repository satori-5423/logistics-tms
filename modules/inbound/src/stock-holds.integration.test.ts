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
import { StockService } from "./stock-service.ts";
import { createTestPool, deleteTenantData, prepareInboundDatabase } from "./test-database.ts";

const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const pool = createTestPool();
const tenants: string[] = [];
const stock = new StockService(pool, async () => new Map());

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

interface Fixture {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  itemName: string;
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    itemId: randomUUID(),
    itemName: "Widget",
  };
}

function itemNames(fixtures: Fixture[], tenantId: string, ids: string[]): Map<string, string> {
  const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
  const wanted = new Set(ids);
  if (fixture && wanted.has(fixture.itemId)) return new Map([[fixture.itemId, fixture.itemName]]);
  return new Map();
}

function createContext(fixtures: Fixture[]): ModuleContext {
  const mdm = {
    getWarehouse: async (tenantId: string, warehouseId: string) =>
      fixtures.find((entry) => entry.tenantId === tenantId && entry.warehouseId === warehouseId)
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
    getItem: async (tenantId: string, itemId: string) => {
      const fixture = fixtures.find(
        (entry) => entry.tenantId === tenantId && entry.itemId === itemId,
      );
      return fixture
        ? {
            id: fixture.itemId,
            sku: "SKU-1",
            name: fixture.itemName,
            unit: "PCS",
            weightKg: 1,
            volumeM3: 0.1,
            batchTracked: false,
            expiryTracked: false,
          }
        : null;
    },
    itemNames: async (tenantId: string, ids: string[]) => itemNames(fixtures, tenantId, ids),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-12T04:00:00.000Z") },
    config,
    ports: { stock, mdm, audit } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  fixtures: Fixture[],
  tenantId: string,
  permissions: Permission[] = ["warehouse:read", "warehouse:write"],
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const caller = principal(tenantId, permissions);
  app.addHook("onRequest", async (request) => {
    request.principal = caller;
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
  registerInboundRoutes(app, createContext(fixtures));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function insertStock(input: {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  batch?: string;
  qtyOnHand: number;
  qtyAllocated?: number;
  expiryDate?: string;
  createdAt?: string;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, expiry_date, qty_on_hand, qty_allocated, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()))`,
    [
      id,
      input.tenantId,
      input.warehouseId,
      input.itemId,
      input.batch ?? "",
      input.expiryDate ?? null,
      input.qtyOnHand,
      input.qtyAllocated ?? 0,
      input.createdAt ?? null,
    ],
  );
  return id;
}

function createHold(app: App, stockId: string, payload: Record<string, unknown>) {
  return app.inject({
    method: "POST",
    url: `/api/v1/inbound/stock/${stockId}/holds`,
    payload,
  });
}

function releaseHold(app: App, id: string) {
  return app.inject({ method: "POST", url: `/api/v1/inbound/stock-holds/${id}/release` });
}

function listHolds(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/stock-holds${query}` });
}

function listStock(app: App, warehouseId: string) {
  return app.inject({ method: "GET", url: `/api/v1/stock?warehouseId=${warehouseId}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("stock holds", () => {
  it("freezes available quantity and releases it again", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 10,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createHold(app, stockId, { quantity: 4, reason: " QA inspection " });
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({
        stockId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        itemName: "Widget",
        quantity: 4,
        reason: "QA inspection",
        status: "ACTIVE",
        releasedAt: null,
      });

      const afterHold = await listStock(app, fixture.warehouseId);
      expect(afterHold.json().items[0]).toMatchObject({
        qtyOnHand: 10,
        qtyAllocated: 0,
        qtyAvailable: 6,
      });

      const overHold = await createHold(app, stockId, { quantity: 7, reason: "too much" });
      expect(overHold.statusCode).toBe(422);
      expect(overHold.json().error.code).toBe("UNPROCESSABLE");
      expect(overHold.json().error.details).toMatchObject({ available: 6 });

      expect((await createHold(app, stockId, { quantity: 6, reason: "rest" })).statusCode).toBe(201);
      expect((await listStock(app, fixture.warehouseId)).json().items[0].qtyAvailable).toBe(0);

      const released = await releaseHold(app, created.json().id);
      expect(released.statusCode).toBe(200);
      expect(released.json().status).toBe("RELEASED");
      expect(released.json().releasedAt).not.toBeNull();
      expect((await listStock(app, fixture.warehouseId)).json().items[0].qtyAvailable).toBe(4);

      const releasedAgain = await releaseHold(app, created.json().id);
      expect(releasedAgain.statusCode).toBe(200);
      expect(releasedAgain.json().status).toBe("RELEASED");

      expect((await listHolds(app, "?status=ACTIVE")).json().items).toHaveLength(1);
      expect((await listHolds(app, "?status=RELEASED")).json().items).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("serialises concurrent holds so they cannot over-freeze", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 10,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const responses = await Promise.all([
        createHold(app, stockId, { quantity: 6, reason: "first" }),
        createHold(app, stockId, { quantity: 6, reason: "second" }),
      ]);
      expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 422]);
      const active = (await listHolds(app, "?status=ACTIVE")).json().items;
      expect(active).toHaveLength(1);
      expect(active[0].quantity).toBe(6);
    } finally {
      await app.close();
    }
  });

  it("makes allocation and availability skip frozen quantity", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 10,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      expect((await createHold(app, stockId, { quantity: 4, reason: "QA" })).statusCode).toBe(201);

      const firstOrder = randomUUID();
      await stock.allocate(fixture.tenantId, firstOrder, fixture.warehouseId, [
        { itemId: fixture.itemId, quantity: 6 },
      ]);
      expect((await listStock(app, fixture.warehouseId)).json().items[0]).toMatchObject({
        qtyOnHand: 10,
        qtyAllocated: 6,
        qtyAvailable: 0,
      });

      const availability = await stock.checkAvailability(
        fixture.tenantId,
        fixture.warehouseId,
        [{ itemId: fixture.itemId, quantity: 1 }],
      );
      expect(availability).toMatchObject({ ok: false, shortages: [{ available: 0 }] });

      await expect(
        stock.allocate(fixture.tenantId, randomUUID(), fixture.warehouseId, [
          { itemId: fixture.itemId, quantity: 1 },
        ]),
      ).rejects.toMatchObject({ code: "UNPROCESSABLE" });

      const holds = (await listHolds(app, "?status=ACTIVE")).json().items;
      expect((await releaseHold(app, holds[0].id)).statusCode).toBe(200);
      expect((await listStock(app, fixture.warehouseId)).json().items[0].qtyAvailable).toBe(4);

      await stock.allocate(fixture.tenantId, randomUUID(), fixture.warehouseId, [
        { itemId: fixture.itemId, quantity: 4 },
      ]);
      expect((await listStock(app, fixture.warehouseId)).json().items[0].qtyAvailable).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("subtracts frozen quantity from replenishment suggestions and stock aging", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 10,
      createdAt: "2026-11-01T04:00:00Z",
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      expect((await createHold(app, stockId, { quantity: 4, reason: "QA" })).statusCode).toBe(201);

      const rule = await app.inject({
        method: "POST",
        url: "/api/v1/inbound/replenishment-rules",
        payload: {
          warehouseId: fixture.warehouseId,
          itemId: fixture.itemId,
          minQty: 8,
          maxQty: 20,
        },
      });
      expect(rule.statusCode).toBe(201);

      const suggestions = await app.inject({
        method: "GET",
        url: `/api/v1/inbound/replenishment/suggestions?warehouseId=${fixture.warehouseId}`,
      });
      expect(suggestions.json().items).toHaveLength(1);
      expect(suggestions.json().items[0]).toMatchObject({
        availableQty: 6,
        suggestedQty: 14,
      });

      const aging = await app.inject({
        method: "GET",
        url:
          `/api/v1/inbound/stock-aging?warehouseId=${fixture.warehouseId}` +
          "&asOf=2026-12-12T04:00:00.000Z",
      });
      expect(aging.statusCode).toBe(200);
      expect(aging.json().items[0]).toMatchObject({
        qtyOnHand: 10,
        qtyAllocated: 0,
        available: 6,
        ageDays: 41,
        bucket: "31-60",
      });
      expect(aging.json().summary.find((entry: { bucket: string }) => entry.bucket === "31-60")).toMatchObject({
        qtyOnHand: 10,
        available: 6,
      });

      const holds = (await listHolds(app, "?status=ACTIVE")).json().items;
      await releaseHold(app, holds[0].id);
      const afterRelease = await app.inject({
        method: "GET",
        url: `/api/v1/inbound/replenishment/suggestions?warehouseId=${fixture.warehouseId}`,
      });
      expect(afterRelease.json().items).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("scopes holds by tenant and requires warehouse:write", async () => {
    const fixtureA = newFixture();
    const fixtureB = newFixture();
    const stockId = await insertStock({
      tenantId: fixtureA.tenantId,
      warehouseId: fixtureA.warehouseId,
      itemId: fixtureA.itemId,
      qtyOnHand: 5,
    });
    const appA = await buildApp([fixtureA, fixtureB], fixtureA.tenantId);
    const appB = await buildApp([fixtureA, fixtureB], fixtureB.tenantId);
    const readOnly = await buildApp([fixtureA], fixtureA.tenantId, ["warehouse:read"]);
    try {
      const created = await createHold(appA, stockId, { quantity: 2, reason: "QA" });
      expect(created.statusCode).toBe(201);
      const holdId = created.json().id;

      expect((await listHolds(appB, `?warehouseId=${fixtureA.warehouseId}`)).json().items).toEqual([]);
      expect((await createHold(appB, stockId, { quantity: 1, reason: "cross" })).statusCode).toBe(404);
      expect((await releaseHold(appB, holdId)).statusCode).toBe(404);

      const forbidden = await createHold(readOnly, stockId, { quantity: 1, reason: "read only" });
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json().error.code).toBe("FORBIDDEN");

      expect((await listHolds(appA, "?status=ACTIVE")).json().items).toHaveLength(1);
      expect((await listHolds(appA, "?status=ACTIVE")).json().items[0].status).toBe("ACTIVE");
    } finally {
      await appA.close();
      await appB.close();
      await readOnly.close();
    }
  });
});
