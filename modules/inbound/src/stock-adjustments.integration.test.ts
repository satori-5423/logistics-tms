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
  qtyOnHand: number;
  qtyAllocated?: number;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand, qty_allocated)
     values ($1, $2, $3, $4, '', $5, $6)`,
    [id, input.tenantId, input.warehouseId, input.itemId, input.qtyOnHand, input.qtyAllocated ?? 0],
  );
  return id;
}

async function insertHold(input: {
  tenantId: string;
  stockId: string;
  quantity: number;
}): Promise<void> {
  await pool.query(
    `insert into inbound.stock_hold (id, tenant_id, stock_id, quantity, reason)
     values ($1, $2, $3, $4, 'test hold')`,
    [randomUUID(), input.tenantId, input.stockId, input.quantity],
  );
}

function createAdjustment(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/stock-adjustments", payload });
}

function decide(app: App, id: string, action: "approve" | "reject") {
  return app.inject({ method: "POST", url: `/api/v1/inbound/stock-adjustments/${id}/${action}` });
}

function listAdjustments(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/stock-adjustments${query}` });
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

describe.skipIf(!databaseReady)("stock adjustments", () => {
  it("creates a pending adjustment, lists it and approves a positive delta", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 10,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createAdjustment(app, {
        stockId,
        delta: 5,
        reason: "  cycle count  ",
      });
      expect(created.statusCode).toBe(201);
      const adjustment = created.json();
      expect(adjustment).toMatchObject({
        stockId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        itemName: "Widget",
        delta: 5,
        reason: "cycle count",
        status: "PENDING",
        requestedBy: userId,
        decidedBy: null,
        decidedAt: null,
      });

      const pending = await listAdjustments(
        app,
        `?status=PENDING&warehouseId=${fixture.warehouseId}`,
      );
      expect(pending.statusCode).toBe(200);
      expect(pending.json().items).toHaveLength(1);

      const approved = await decide(app, adjustment.id, "approve");
      expect(approved.statusCode).toBe(200);
      expect(approved.json()).toMatchObject({
        status: "APPROVED",
        decidedBy: userId,
      });
      expect(approved.json().decidedAt).not.toBeNull();

      expect((await listStock(app, fixture.warehouseId)).json().items[0]).toMatchObject({
        qtyOnHand: 15,
        qtyAllocated: 0,
        qtyAvailable: 15,
      });
      expect((await listAdjustments(app, "?status=APPROVED")).json().items).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("approves a negative delta while leaving a non-negative available quantity", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 10,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createAdjustment(app, { stockId, delta: -4, reason: "damage" });
      expect(created.statusCode).toBe(201);

      const approved = await decide(app, created.json().id, "approve");
      expect(approved.statusCode).toBe(200);
      expect(approved.json().status).toBe("APPROVED");
      expect((await listStock(app, fixture.warehouseId)).json().items[0]).toMatchObject({
        qtyOnHand: 6,
        qtyAvailable: 6,
      });
    } finally {
      await app.close();
    }
  });

  it("blocks a negative delta that would make availability negative", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 10,
      qtyAllocated: 4,
    });
    await insertHold({ tenantId: fixture.tenantId, stockId, quantity: 3 });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const tooLarge = await createAdjustment(app, { stockId, delta: -4, reason: "loss" });
      expect(tooLarge.statusCode).toBe(201);

      const blocked = await decide(app, tooLarge.json().id, "approve");
      expect(blocked.statusCode).toBe(422);
      expect(blocked.json().error.code).toBe("UNPROCESSABLE");
      expect(blocked.json().error.details).toMatchObject({ available: 3, delta: -4 });
      expect((await listStock(app, fixture.warehouseId)).json().items[0]).toMatchObject({
        qtyOnHand: 10,
        qtyAvailable: 3,
      });
      expect((await listAdjustments(app, "?status=PENDING")).json().items).toHaveLength(1);

      const boundary = await createAdjustment(app, { stockId, delta: -3, reason: "loss" });
      expect(boundary.statusCode).toBe(201);
      expect((await decide(app, boundary.json().id, "approve")).statusCode).toBe(200);
      expect((await listStock(app, fixture.warehouseId)).json().items[0]).toMatchObject({
        qtyOnHand: 7,
        qtyAllocated: 4,
        qtyAvailable: 0,
      });
    } finally {
      await app.close();
    }
  });

  it("rejects adjustments and refuses to decide more than once", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 10,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const rejected = await createAdjustment(app, { stockId, delta: -2, reason: "wrong count" });
      const decision = await decide(app, rejected.json().id, "reject");
      expect(decision.statusCode).toBe(200);
      expect(decision.json()).toMatchObject({ status: "REJECTED", decidedBy: userId });
      expect((await listStock(app, fixture.warehouseId)).json().items[0].qtyOnHand).toBe(10);

      expect((await decide(app, rejected.json().id, "approve")).statusCode).toBe(409);
      expect((await decide(app, rejected.json().id, "reject")).statusCode).toBe(409);

      const approved = await createAdjustment(app, { stockId, delta: 1, reason: "found" });
      expect((await decide(app, approved.json().id, "approve")).statusCode).toBe(200);
      expect((await decide(app, approved.json().id, "approve")).statusCode).toBe(409);
      expect((await decide(app, approved.json().id, "reject")).statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("scopes adjustments by tenant", async () => {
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
    try {
      const created = await createAdjustment(appA, { stockId, delta: 1, reason: "count" });
      expect(created.statusCode).toBe(201);
      const id = created.json().id;

      expect((await listAdjustments(appB, `?warehouseId=${fixtureA.warehouseId}`)).json().items).toEqual([]);
      expect((await decide(appB, id, "approve")).statusCode).toBe(404);
      expect((await decide(appB, id, "reject")).statusCode).toBe(404);

      expect((await listAdjustments(appA, "?status=PENDING")).json().items).toHaveLength(1);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("validates payloads and requires warehouse:write", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      qtyOnHand: 5,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      expect((await createAdjustment(app, { stockId, delta: 0, reason: "zero" })).statusCode).toBe(400);
      expect(
        (await createAdjustment(app, { stockId, delta: 1, reason: " " })).statusCode,
      ).toBe(400);
      expect(
        (await createAdjustment(app, { stockId: randomUUID(), delta: 1, reason: "missing" })).statusCode,
      ).toBe(404);
      expect((await listAdjustments(app, "?status=DONE")).statusCode).toBe(400);

      const forbiddenCreate = await createAdjustment(readOnly, {
        stockId,
        delta: 1,
        reason: "read only",
      });
      expect(forbiddenCreate.statusCode).toBe(403);
      expect((await decide(readOnly, randomUUID(), "approve")).statusCode).toBe(403);
      expect((await decide(readOnly, randomUUID(), "reject")).statusCode).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
    }
  });
});
