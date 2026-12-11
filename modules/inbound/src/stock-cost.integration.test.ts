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

interface AuditCall {
  tenantId: string;
  action: string;
  entity: string;
  entityId?: string;
  data?: unknown;
}

interface Fixture {
  tenantId: string;
  warehouseId: string;
  otherWarehouseId: string;
  itemId: string;
  otherItemId: string;
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    otherWarehouseId: randomUUID(),
    itemId: randomUUID(),
    otherItemId: randomUUID(),
  };
}

function createContext(fixtures: Fixture[], audits?: AuditCall[]): ModuleContext {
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
    itemNames: async () => new Map(),
  } as unknown as Ports["mdm"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-16T04:00:00.000Z") },
    config,
    ports: {
      mdm,
      audit: {
        record: async (input: AuditCall) => {
          audits?.push(input);
        },
      },
    } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  fixtures: Fixture[],
  tenantId: string,
  options: { permissions?: Permission[]; authenticated?: boolean; audits?: AuditCall[] } = {},
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const authenticated = options.authenticated ?? true;
  const caller = principal(tenantId, options.permissions ?? ["warehouse:read", "warehouse:write"]);
  app.addHook("onRequest", async (request) => {
    request.principal = authenticated ? caller : null;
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
  registerInboundRoutes(app, createContext(fixtures, options.audits));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function insertStock(
  fixture: Fixture,
  overrides: {
    warehouseId?: string;
    itemId?: string;
    batch?: string;
    qtyOnHand?: number;
    qtyAllocated?: number;
  } = {},
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand, qty_allocated)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      fixture.tenantId,
      overrides.warehouseId ?? fixture.warehouseId,
      overrides.itemId ?? fixture.itemId,
      overrides.batch ?? "",
      overrides.qtyOnHand ?? 10,
      overrides.qtyAllocated ?? 0,
    ],
  );
  return id;
}

function putCost(app: App, stockId: string, payload: Record<string, unknown>) {
  return app.inject({
    method: "PUT",
    url: `/api/v1/inbound/stock/${stockId}/cost`,
    payload,
  });
}

function valuation(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/stock-valuation${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("stock cost and valuation", () => {
  it("upserts a stock cost, normalizes currency and audits the change", async () => {
    const fixture = newFixture();
    const stockId = await insertStock(fixture);
    const audits: AuditCall[] = [];
    const app = await buildApp([fixture], fixture.tenantId, { audits });
    try {
      const created = await putCost(app, stockId, { unitCost: 250, currency: " cny " });
      expect(created.statusCode).toBe(200);
      expect(created.json()).toMatchObject({
        stockId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        unitCost: 250,
        currency: "CNY",
      });
      expect(Object.keys(created.json()).sort()).toEqual(
        ["currency", "itemId", "stockId", "unitCost", "updatedAt", "warehouseId"].sort(),
      );
      expect(audits).toEqual([
        expect.objectContaining({
          tenantId: fixture.tenantId,
          action: "stock_cost.set",
          entityId: stockId,
          data: { stockId, unitCost: 250, currency: "CNY" },
        }),
      ]);

      const updated = await putCost(app, stockId, { unitCost: 300, currency: "USD" });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ stockId, unitCost: 300, currency: "USD" });
      expect(audits).toHaveLength(2);

      const { rows } = await pool.query(
        `select count(*)::int as count from inbound.stock_cost where stock_id = $1`,
        [stockId],
      );
      expect(rows[0].count).toBe(1);
      const { rows: stored } = await pool.query(
        `select unit_cost, currency, updated_by from inbound.stock_cost where stock_id = $1`,
        [stockId],
      );
      expect(stored[0]).toEqual({ unit_cost: 300, currency: "USD", updated_by: userId });
    } finally {
      await app.close();
    }
  });

  it("rejects unknown or invalid stock ids and invalid payloads", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const fixtures = [fixture, other];
    const stockId = await insertStock(fixture);
    const foreignStockId = await insertStock(other);
    const app = await buildApp(fixtures, fixture.tenantId);
    try {
      expect((await putCost(app, randomUUID(), { unitCost: 1, currency: "USD" })).statusCode).toBe(404);
      expect((await putCost(app, "not-a-uuid", { unitCost: 1, currency: "USD" })).statusCode).toBe(404);
      expect((await putCost(app, foreignStockId, { unitCost: 1, currency: "USD" })).statusCode).toBe(404);
      expect((await putCost(app, stockId, { unitCost: -1, currency: "USD" })).statusCode).toBe(400);
      expect((await putCost(app, stockId, { unitCost: 1.5, currency: "USD" })).statusCode).toBe(400);
      expect(
        (await putCost(app, stockId, { unitCost: 2147483648, currency: "USD" })).statusCode,
      ).toBe(400);
      expect((await putCost(app, stockId, { unitCost: 1, currency: "US" })).statusCode).toBe(400);
      expect((await putCost(app, stockId, { unitCost: 1, currency: "USDD" })).statusCode).toBe(400);
      expect((await putCost(app, stockId, { unitCost: 1, currency: "12A" })).statusCode).toBe(400);
      expect((await putCost(app, stockId, { unitCost: 1 })).statusCode).toBe(400);
      expect((await putCost(app, stockId, { currency: "USD" })).statusCode).toBe(400);

      expect((await valuation(app)).json().items[0]).toMatchObject({
        stockId,
        unitCost: null,
        currency: null,
        value: null,
      });
    } finally {
      await app.close();
    }
  });

  it("computes valuation, multi-currency totals, unvalued stock and filters", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const fixtures = [fixture, other];
    const a = await insertStock(fixture, {
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      batch: "B1",
      qtyOnHand: 3,
      qtyAllocated: 1,
    });
    const b = await insertStock(fixture, {
      warehouseId: fixture.warehouseId,
      itemId: fixture.itemId,
      batch: "B2",
      qtyOnHand: 5,
    });
    const c = await insertStock(fixture, {
      warehouseId: fixture.otherWarehouseId,
      itemId: fixture.otherItemId,
      batch: "",
      qtyOnHand: 2,
    });
    const zero = await insertStock(fixture, {
      warehouseId: fixture.otherWarehouseId,
      itemId: fixture.itemId,
      batch: "Z",
      qtyOnHand: 0,
    });
    const unvalued = await insertStock(fixture, {
      warehouseId: fixture.warehouseId,
      itemId: fixture.otherItemId,
      batch: "U1",
      qtyOnHand: 7,
    });
    const unvaluedZero = await insertStock(fixture, {
      warehouseId: fixture.warehouseId,
      itemId: fixture.otherItemId,
      batch: "U2",
      qtyOnHand: 0,
    });
    const foreignStock = await insertStock(other, { qtyOnHand: 4 });

    const app = await buildApp(fixtures, fixture.tenantId);
    const otherApp = await buildApp(fixtures, other.tenantId);
    try {
      expect((await putCost(app, a, { unitCost: 100, currency: "USD" })).statusCode).toBe(200);
      expect((await putCost(app, b, { unitCost: 100, currency: "USD" })).statusCode).toBe(200);
      expect((await putCost(app, c, { unitCost: 7, currency: "CNY" })).statusCode).toBe(200);
      expect((await putCost(app, zero, { unitCost: 50, currency: "EUR" })).statusCode).toBe(200);
      expect((await putCost(otherApp, foreignStock, { unitCost: 9, currency: "JPY" })).statusCode).toBe(200);

      const report = await valuation(app);
      expect(report.statusCode).toBe(200);
      const body = report.json();
      const expectedOrder = [...body.items].sort(
        (x: { warehouseId: string; itemId: string; batch: string; stockId: string }, y: typeof x) =>
          x.warehouseId.localeCompare(y.warehouseId) ||
          x.itemId.localeCompare(y.itemId) ||
          x.batch.localeCompare(y.batch) ||
          x.stockId.localeCompare(y.stockId),
      );
      expect(body.items).toEqual(expectedOrder);
      expect(body.items).toHaveLength(6);
      expect(body.items.map((item: { stockId: string }) => item.stockId)).not.toContain(
        foreignStock,
      );

      const byId = Object.fromEntries(
        body.items.map((item: { stockId: string }) => [item.stockId, item]),
      );
      expect(byId[a]).toEqual({
        stockId: a,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B1",
        qtyOnHand: 3,
        qtyAllocated: 1,
        unitCost: 100,
        currency: "USD",
        value: 300,
      });
      expect(byId[b]).toMatchObject({ value: 500, currency: "USD" });
      expect(byId[c]).toMatchObject({ value: 14, currency: "CNY" });
      expect(byId[zero]).toMatchObject({ value: 0, currency: "EUR" });
      expect(byId[unvalued]).toMatchObject({
        unitCost: null,
        currency: null,
        value: null,
      });
      expect(byId[unvaluedZero]).toMatchObject({ unitCost: null, value: null });

      expect(body.totals).toEqual([
        { currency: "CNY", value: 14 },
        { currency: "EUR", value: 0 },
        { currency: "USD", value: 800 },
      ]);
      expect(body.unvalued).toEqual({ stockCount: 2, qtyOnHand: 7 });

      const firstWarehouse = (await valuation(app, `?warehouseId=${fixture.warehouseId}`)).json();
      expect(firstWarehouse.items.map((item: { stockId: string }) => item.stockId).sort()).toEqual(
        [a, b, unvalued, unvaluedZero].sort(),
      );
      expect(firstWarehouse.totals).toEqual([{ currency: "USD", value: 800 }]);
      expect(firstWarehouse.unvalued).toEqual({ stockCount: 2, qtyOnHand: 7 });

      const otherItem = (await valuation(app, `?itemId=${fixture.otherItemId}`)).json();
      expect(otherItem.items.map((item: { stockId: string }) => item.stockId).sort()).toEqual(
        [c, unvalued, unvaluedZero].sort(),
      );
      expect(otherItem.totals).toEqual([{ currency: "CNY", value: 14 }]);
      expect(otherItem.unvalued).toEqual({ stockCount: 2, qtyOnHand: 7 });

      const both = (
        await valuation(
          app,
          `?warehouseId=${fixture.otherWarehouseId}&itemId=${fixture.otherItemId}`,
        )
      ).json();
      expect(both.items.map((item: { stockId: string }) => item.stockId)).toEqual([c]);
      expect(both.totals).toEqual([{ currency: "CNY", value: 14 }]);
      expect(both.unvalued).toEqual({ stockCount: 0, qtyOnHand: 0 });

      expect((await valuation(app, `?warehouseId=${randomUUID()}`)).statusCode).toBe(404);
      expect((await valuation(app, "?warehouseId=nope")).statusCode).toBe(400);
      expect((await valuation(app, "?itemId=nope")).statusCode).toBe(400);

      const foreign = (await valuation(otherApp)).json();
      expect(foreign.items.map((item: { stockId: string }) => item.stockId)).toEqual([
        foreignStock,
      ]);
      expect(foreign.totals).toEqual([{ currency: "JPY", value: 36 }]);
      expect(foreign.unvalued).toEqual({ stockCount: 0, qtyOnHand: 0 });
    } finally {
      await app.close();
      await otherApp.close();
    }
  });

  it("returns empty results, isolates tenants and enforces permissions", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const blank = newFixture();
    const fixtures = [fixture, other, blank];
    const stockId = await insertStock(fixture, { qtyOnHand: 2 });
    const foreignStockId = await insertStock(other, { qtyOnHand: 2 });
    const app = await buildApp(fixtures, fixture.tenantId);
    const otherApp = await buildApp(fixtures, other.tenantId);
    const blankApp = await buildApp(fixtures, blank.tenantId);
    const readOnly = await buildApp(fixtures, fixture.tenantId, { permissions: ["warehouse:read"] });
    const writeOnly = await buildApp(fixtures, fixture.tenantId, { permissions: ["warehouse:write"] });
    const noPermissions = await buildApp(fixtures, fixture.tenantId, { permissions: [] });
    const unauthenticated = await buildApp(fixtures, fixture.tenantId, { authenticated: false });
    try {
      const empty = await valuation(blankApp);
      expect(empty.statusCode).toBe(200);
      expect(empty.json()).toEqual({
        items: [],
        totals: [],
        unvalued: { stockCount: 0, qtyOnHand: 0 },
      });

      expect((await putCost(app, stockId, { unitCost: 10, currency: "USD" })).statusCode).toBe(200);
      expect((await putCost(otherApp, stockId, { unitCost: 20, currency: "EUR" })).statusCode).toBe(404);
      expect((await putCost(otherApp, foreignStockId, { unitCost: 20, currency: "EUR" })).statusCode).toBe(200);
      expect((await valuation(otherApp)).json().totals).toEqual([{ currency: "EUR", value: 40 }]);

      expect((await putCost(readOnly, stockId, { unitCost: 5, currency: "USD" })).statusCode).toBe(403);
      expect((await valuation(readOnly)).statusCode).toBe(200);
      expect((await valuation(writeOnly)).statusCode).toBe(403);
      expect((await valuation(noPermissions)).statusCode).toBe(403);
      expect((await putCost(writeOnly, stockId, { unitCost: 5, currency: "USD" })).statusCode).toBe(200);

      expect((await putCost(unauthenticated, stockId, { unitCost: 5, currency: "USD" })).statusCode).toBe(401);
      expect((await valuation(unauthenticated)).statusCode).toBe(401);
    } finally {
      await app.close();
      await otherApp.close();
      await blankApp.close();
      await readOnly.close();
      await writeOnly.close();
      await noPermissions.close();
      await unauthenticated.close();
    }
  });

  it("removes the cost when the stock row is deleted", async () => {
    const fixture = newFixture();
    const stockId = await insertStock(fixture);
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      expect((await putCost(app, stockId, { unitCost: 12, currency: "USD" })).statusCode).toBe(200);
      await pool.query(`delete from inbound.stock where tenant_id = $1 and id = $2`, [
        fixture.tenantId,
        stockId,
      ]);
      const { rows } = await pool.query(
        `select count(*)::int as count from inbound.stock_cost where stock_id = $1`,
        [stockId],
      );
      expect(rows[0].count).toBe(0);
      expect((await valuation(app)).json()).toEqual({
        items: [],
        totals: [],
        unvalued: { stockCount: 0, qtyOnHand: 0 },
      });
    } finally {
      await app.close();
    }
  });
});
