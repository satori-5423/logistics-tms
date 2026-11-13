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
import { allocationTtlMinutes, StockService } from "./stock-service.ts";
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

interface Fixture {
  tenantId: string;
  warehouseId: string;
  itemId: string;
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    itemId: randomUUID(),
  };
}

function createContext(fixtures: Fixture[]): ModuleContext {
  const stock = new StockService(pool, async () => new Map([[fixtures[0]?.itemId ?? "", "Widget"]]));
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
    getItem: async (tenantId: string, itemId: string) =>
      fixtures.find((entry) => entry.tenantId === tenantId && entry.itemId === itemId)
        ? {
            id: itemId,
            sku: "SKU-1",
            name: "Widget",
            unit: "PCS",
            weightKg: 1,
            volumeM3: 0.1,
            batchTracked: false,
            expiryTracked: false,
          }
        : null,
    itemNames: async () => new Map(),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date() },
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
  batch: string;
  quantity: number;
}): Promise<void> {
  await pool.query(
    `insert into inbound.stock (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6)`,
    [randomUUID(), input.tenantId, input.warehouseId, input.itemId, input.batch, input.quantity],
  );
}

async function allocations(tenantId: string): Promise<
  Array<{ order_id: string; stock_id: string; quantity: number; expires_at: Date }>
> {
  const { rows } = await pool.query<{
    order_id: string;
    stock_id: string;
    quantity: number;
    expires_at: Date;
  }>(
    `select order_id, stock_id, quantity, expires_at
       from inbound.allocation
      where tenant_id = $1
      order by order_id, stock_id`,
    [tenantId],
  );
  return rows.map((row) => ({ ...row, quantity: Number(row.quantity) }));
}

async function allocatedByStock(tenantId: string): Promise<Map<string, number>> {
  const { rows } = await pool.query<{ stock_id: string; allocated: number }>(
    `select id as stock_id, qty_allocated as allocated
       from inbound.stock
      where tenant_id = $1
      order by id`,
    [tenantId],
  );
  return new Map(rows.map((row) => [row.stock_id, Number(row.allocated)]));
}

function releaseExpired(app: App) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/allocations/release-expired" });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("allocation expiry", () => {
  it("stamps new allocations with the default 30 minute TTL", async () => {
    const fixture = newFixture();
    await insertStock({ ...fixture, batch: "", quantity: 10 });
    const orderId = randomUUID();
    const stock = new StockService(pool, async () => new Map());
    await stock.allocate(fixture.tenantId, orderId, fixture.warehouseId, [
      { itemId: fixture.itemId, quantity: 5 },
    ]);
    const rows = await allocations(fixture.tenantId);
    expect(rows).toHaveLength(1);
    const ttl = allocationTtlMinutes();
    const remainingMs = rows[0]!.expires_at.getTime() - Date.now();
    expect(remainingMs).toBeGreaterThan(Math.max(1, ttl - 5) * 60_000);
    expect(remainingMs).toBeLessThan((ttl + 5) * 60_000);
  });

  it("releases only expired allocations and is idempotent", async () => {
    const fixture = newFixture();
    await insertStock({ ...fixture, batch: "L1", quantity: 5 });
    await insertStock({ ...fixture, batch: "L2", quantity: 5 });
    const stock = new StockService(pool, async () => new Map());
    const expiredOrder = randomUUID();
    const liveOrder = randomUUID();
    await stock.allocate(fixture.tenantId, expiredOrder, fixture.warehouseId, [
      { itemId: fixture.itemId, quantity: 8 },
    ]);
    await stock.allocate(fixture.tenantId, liveOrder, fixture.warehouseId, [
      { itemId: fixture.itemId, quantity: 2 },
    ]);
    await pool.query(
      `update inbound.allocation set expires_at = now() - interval '1 minute'
        where tenant_id = $1 and order_id = $2`,
      [fixture.tenantId, expiredOrder],
    );

    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const released = await releaseExpired(app);
      expect(released.statusCode).toBe(200);
      expect(released.json()).toEqual({ lines: 2, quantity: 8 });

      const remaining = await allocations(fixture.tenantId);
      expect(remaining).toHaveLength(1);
      expect(remaining[0]!.order_id).toBe(liveOrder);

      const allocated = await allocatedByStock(fixture.tenantId);
      expect([...allocated.values()].reduce((sum, value) => sum + value, 0)).toBe(2);

      const again = await releaseExpired(app);
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual({ lines: 0, quantity: 0 });
      expect(await allocations(fixture.tenantId)).toHaveLength(1);

      // The live allocation is still covered by its future expiry.
      const liveRemainingMs = (await allocations(fixture.tenantId))[0]!.expires_at.getTime() - Date.now();
      expect(liveRemainingMs).toBeGreaterThan(0);
    } finally {
      await app.close();
    }
  });

  it("scopes expired releases by tenant", async () => {
    const fixture = newFixture();
    const other = newFixture();
    await insertStock({ ...fixture, batch: "", quantity: 10 });
    const stock = new StockService(pool, async () => new Map());
    const orderId = randomUUID();
    await stock.allocate(fixture.tenantId, orderId, fixture.warehouseId, [
      { itemId: fixture.itemId, quantity: 4 },
    ]);
    await pool.query(
      `update inbound.allocation set expires_at = now() - interval '1 minute'
        where tenant_id = $1 and order_id = $2`,
      [fixture.tenantId, orderId],
    );

    const appA = await buildApp([fixture, other], fixture.tenantId);
    const appB = await buildApp([fixture, other], other.tenantId);
    try {
      const fromB = await releaseExpired(appB);
      expect(fromB.statusCode).toBe(200);
      expect(fromB.json()).toEqual({ lines: 0, quantity: 0 });
      expect(await allocations(fixture.tenantId)).toHaveLength(1);

      const fromA = await releaseExpired(appA);
      expect(fromA.json()).toEqual({ lines: 1, quantity: 4 });
      expect(await allocations(fixture.tenantId)).toHaveLength(0);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("requires warehouse:write", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      const response = await releaseExpired(app);
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe("FORBIDDEN");
    } finally {
      await app.close();
    }
  });
});
