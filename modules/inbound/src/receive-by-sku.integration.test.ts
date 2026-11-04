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
const stock = new StockService(pool, async (_tenantId, ids) => new Map(ids.map((id) => [id, id])));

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
  sku: string;
}

function newFixture(tenantId: string, sku: string): Fixture {
  return { tenantId, warehouseId: randomUUID(), itemId: randomUUID(), sku };
}

function createContext(fixtures: Fixture[]): ModuleContext {
  const mdm = {
    getWarehouse: async (tenantId: string, warehouseId: string) =>
      fixtures.some((fixture) => fixture.tenantId === tenantId && fixture.warehouseId === warehouseId)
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
    getItemBySku: async (tenantId: string, sku: string) => {
      const fixture = fixtures.find((entry) => entry.tenantId === tenantId && entry.sku === sku);
      return fixture
        ? {
            id: fixture.itemId,
            sku: fixture.sku,
            name: `Item ${fixture.sku}`,
            unit: "PCS",
            weightKg: 1,
            volumeM3: 0.1,
            batchTracked: true,
            expiryTracked: true,
          }
        : null;
    },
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

interface StockRow {
  item_id: string;
  batch: string;
  qty_on_hand: number;
}

async function stockRows(tenantId: string): Promise<StockRow[]> {
  const { rows } = await pool.query<StockRow>(
    `select item_id, batch, qty_on_hand
       from inbound.stock
      where tenant_id = $1
      order by item_id, batch`,
    [tenantId],
  );
  return rows.map((row) => ({ ...row, qty_on_hand: Number(row.qty_on_hand) }));
}

function receive(app: Awaited<ReturnType<typeof buildApp>>, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/receive-by-sku", payload });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("POST /api/v1/inbound/receive-by-sku", () => {
  it("resolves the item by SKU and receives stock", async () => {
    const tenantId = newTenant();
    const fixture = newFixture(tenantId, "SKU-1");
    const app = await buildApp([fixture], tenantId);
    try {
      const response = await receive(app, {
        warehouseId: fixture.warehouseId,
        sku: "  SKU-1  ",
        quantity: 5,
        batch: "B2026-01",
        expiryDate: "2027-01-31",
      });

      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B2026-01",
        expiryDate: "2027-01-31",
        qtyOnHand: 5,
        qtyAllocated: 0,
        qtyAvailable: 5,
      });
      await expect(stockRows(tenantId)).resolves.toEqual([
        { item_id: fixture.itemId, batch: "B2026-01", qty_on_hand: 5 },
      ]);
    } finally {
      await app.close();
    }
  });

  it("accumulates repeated scans of the same SKU and batch", async () => {
    const tenantId = newTenant();
    const fixture = newFixture(tenantId, "SKU-ACC");
    const app = await buildApp([fixture], tenantId);
    try {
      const body = { warehouseId: fixture.warehouseId, sku: fixture.sku, batch: "B1" };
      expect((await receive(app, { ...body, quantity: 5 })).statusCode).toBe(201);
      expect((await receive(app, { ...body, quantity: 3 })).statusCode).toBe(201);

      await expect(stockRows(tenantId)).resolves.toEqual([
        { item_id: fixture.itemId, batch: "B1", qty_on_hand: 8 },
      ]);
    } finally {
      await app.close();
    }
  });

  it("returns 404 for an unknown SKU and creates no stock", async () => {
    const tenantId = newTenant();
    const fixture = newFixture(tenantId, "SKU-1");
    const app = await buildApp([fixture], tenantId);
    try {
      const response = await receive(app, {
        warehouseId: fixture.warehouseId,
        sku: "SKU-MISSING",
        quantity: 1,
      });
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe("NOT_FOUND");
      await expect(stockRows(tenantId)).resolves.toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("returns 404 for a warehouse outside the tenant", async () => {
    const tenantId = newTenant();
    const otherTenant = newTenant();
    const fixture = newFixture(tenantId, "SKU-1");
    const otherFixture = newFixture(otherTenant, "SKU-1");
    const app = await buildApp([fixture, otherFixture], tenantId);
    try {
      const response = await receive(app, {
        warehouseId: otherFixture.warehouseId,
        sku: fixture.sku,
        quantity: 1,
      });
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe("NOT_FOUND");
      await expect(stockRows(tenantId)).resolves.toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("does not resolve a SKU from another tenant", async () => {
    const tenantA = newTenant();
    const tenantB = newTenant();
    const fixtureA = newFixture(tenantA, "SKU-A");
    const fixtureB = newFixture(tenantB, "SKU-B");
    const appA = await buildApp([fixtureA, fixtureB], tenantA);
    const appB = await buildApp([fixtureA, fixtureB], tenantB);
    try {
      const crossTenant = await receive(appB, {
        warehouseId: fixtureB.warehouseId,
        sku: fixtureA.sku,
        quantity: 2,
      });
      expect(crossTenant.statusCode).toBe(404);
      expect(crossTenant.json().error.code).toBe("NOT_FOUND");

      const own = await receive(appB, {
        warehouseId: fixtureB.warehouseId,
        sku: fixtureB.sku,
        quantity: 2,
      });
      expect(own.statusCode).toBe(201);

      await expect(stockRows(tenantA)).resolves.toEqual([]);
      await expect(stockRows(tenantB)).resolves.toEqual([
        { item_id: fixtureB.itemId, batch: "", qty_on_hand: 2 },
      ]);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("rejects non-positive or non-integer quantities", async () => {
    const tenantId = newTenant();
    const fixture = newFixture(tenantId, "SKU-1");
    const app = await buildApp([fixture], tenantId);
    try {
      for (const quantity of [0, -1, 1.5, "5"]) {
        const response = await receive(app, {
          warehouseId: fixture.warehouseId,
          sku: fixture.sku,
          quantity,
        });
        expect(response.statusCode).toBe(400);
        expect(response.json().error.code).toBe("VALIDATION_FAILED");
      }
      await expect(stockRows(tenantId)).resolves.toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("requires warehouse:write", async () => {
    const tenantId = newTenant();
    const fixture = newFixture(tenantId, "SKU-1");
    const app = await buildApp([fixture], tenantId, ["warehouse:read"]);
    try {
      const response = await receive(app, {
        warehouseId: fixture.warehouseId,
        sku: fixture.sku,
        quantity: 1,
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe("FORBIDDEN");
    } finally {
      await app.close();
    }
  });
});
