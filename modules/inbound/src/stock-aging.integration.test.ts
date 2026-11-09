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

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

const databaseReady = await prepareInboundDatabase(pool);

const asOf = "2026-12-11T04:00:00.000Z";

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

const stock = new StockService(pool, async () => new Map());

interface Fixture {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  itemName: string;
  extraWarehouseId: string;
  extraItemId: string;
  extraItemName: string;
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    itemId: randomUUID(),
    itemName: "Widget",
    extraWarehouseId: randomUUID(),
    extraItemId: randomUUID(),
    extraItemName: "Gadget",
  };
}

function itemNames(fixtures: Fixture[], tenantId: string, ids: string[]): Map<string, string> {
  const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
  const wanted = new Set(ids);
  const names = new Map<string, string>();
  if (fixture) {
    if (wanted.has(fixture.itemId)) names.set(fixture.itemId, fixture.itemName);
    if (wanted.has(fixture.extraItemId)) names.set(fixture.extraItemId, fixture.extraItemName);
  }
  return names;
}

function createContext(fixtures: Fixture[], clockNow: Date): ModuleContext {
  const mdm = {
    itemNames: async (tenantId: string, ids: string[]) => itemNames(fixtures, tenantId, ids),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => clockNow },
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
  options: { permissions?: Permission[]; clockNow?: Date } = {},
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const caller = principal(tenantId, options.permissions ?? ["warehouse:read"]);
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
  registerInboundRoutes(app, createContext(fixtures, options.clockNow ?? new Date(asOf)));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function insertStock(input: {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  batch: string;
  qtyOnHand: number;
  qtyAllocated?: number;
  expiryDate?: string;
  createdAt: string;
}) {
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, expiry_date, qty_on_hand, qty_allocated, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      randomUUID(),
      input.tenantId,
      input.warehouseId,
      input.itemId,
      input.batch,
      input.expiryDate ?? null,
      input.qtyOnHand,
      input.qtyAllocated ?? 0,
      input.createdAt,
    ],
  );
}

function aging(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/stock-aging${query}` });
}

function byBatch(items: Array<{ batch: string | null }>): Map<string, Record<string, unknown>> {
  return new Map(items.map((item) => [item.batch ?? "", item as Record<string, unknown>]));
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("GET /api/v1/inbound/stock-aging", () => {
  it("buckets lots by Shanghai natural days and flags expired lots", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const app = await buildApp([fixture, other], fixture.tenantId);
    try {
      // Ages relative to 2026-12-11 04:00Z (Shanghai 2026-12-11 12:00).
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B30",
        qtyOnHand: 10,
        qtyAllocated: 2,
        expiryDate: "2027-06-30",
        createdAt: "2026-11-11T04:00:00Z",
      });
      // 2026-11-10T16:30Z is already 2026-11-11 in Shanghai: age 30, not 31.
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B-SHANGHAI",
        qtyOnHand: 2,
        createdAt: "2026-11-10T16:30:00Z",
      });
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B31",
        qtyOnHand: 5,
        createdAt: "2026-11-10T04:00:00Z",
      });
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B60",
        qtyOnHand: 1,
        createdAt: "2026-10-12T04:00:00Z",
      });
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B61-EXPIRED",
        qtyOnHand: 8,
        qtyAllocated: 8,
        expiryDate: "2026-12-10",
        createdAt: "2026-10-11T04:00:00Z",
      });
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B90",
        qtyOnHand: 2,
        qtyAllocated: 1,
        createdAt: "2026-09-12T04:00:00Z",
      });
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "B91",
        qtyOnHand: 3,
        qtyAllocated: 1,
        // Same calendar day as asOf in Shanghai: not expired yet.
        expiryDate: "2026-12-11",
        createdAt: "2026-09-11T04:00:00Z",
      });
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.extraWarehouseId,
        itemId: fixture.extraItemId,
        batch: "W2-30",
        qtyOnHand: 4,
        createdAt: "2026-11-11T04:00:00Z",
      });
      await insertStock({
        tenantId: other.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "OTHER-TENANT",
        qtyOnHand: 99,
        createdAt: "2026-11-11T04:00:00Z",
      });

      const response = await aging(
        app,
        `?asOf=${encodeURIComponent(asOf)}&warehouseId=${fixture.warehouseId}`,
      );
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.asOf).toBe(new Date(asOf).toISOString());
      expect(body.items).toHaveLength(7);

      const rows = byBatch(body.items);
      expect(rows.get("B30")).toMatchObject({
        itemId: fixture.itemId,
        itemName: "Widget",
        warehouseId: fixture.warehouseId,
        expiryDate: "2027-06-30",
        qtyOnHand: 10,
        qtyAllocated: 2,
        available: 8,
        ageDays: 30,
        bucket: "0-30",
        expired: false,
      });
      expect(rows.get("B-SHANGHAI")).toMatchObject({ ageDays: 30, bucket: "0-30" });
      expect(rows.get("B31")).toMatchObject({ ageDays: 31, bucket: "31-60" });
      expect(rows.get("B60")).toMatchObject({ ageDays: 60, bucket: "31-60" });
      expect(rows.get("B61-EXPIRED")).toMatchObject({
        ageDays: 61,
        bucket: "61-90",
        expiryDate: "2026-12-10",
        available: 0,
        expired: true,
      });
      expect(rows.get("B90")).toMatchObject({ ageDays: 90, bucket: "61-90", available: 1 });
      expect(rows.get("B91")).toMatchObject({
        ageDays: 91,
        bucket: "90+",
        expiryDate: "2026-12-11",
        expired: false,
      });

      expect(body.summary).toEqual([
        { bucket: "0-30", qtyOnHand: 12, available: 10 },
        { bucket: "31-60", qtyOnHand: 6, available: 6 },
        { bucket: "61-90", qtyOnHand: 10, available: 1 },
        { bucket: "90+", qtyOnHand: 3, available: 2 },
      ]);
    } finally {
      await app.close();
    }
  });

  it("includes all warehouses when no filter is given and defaults asOf to the clock", async () => {
    const fixture = newFixture();
    const clockNow = new Date(asOf);
    const app = await buildApp([fixture], fixture.tenantId, { clockNow });
    try {
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        batch: "W1",
        qtyOnHand: 10,
        createdAt: "2026-11-11T04:00:00Z",
      });
      await insertStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.extraWarehouseId,
        itemId: fixture.extraItemId,
        batch: "W2",
        qtyOnHand: 4,
        createdAt: "2026-11-11T04:00:00Z",
      });

      const response = await aging(app);
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.asOf).toBe(new Date(asOf).toISOString());
      expect(body.items).toHaveLength(2);
      expect(body.items.map((item: { itemName: string }) => item.itemName).sort()).toEqual([
        "Gadget",
        "Widget",
      ]);
      expect(body.summary[0]).toEqual({ bucket: "0-30", qtyOnHand: 14, available: 14 });
    } finally {
      await app.close();
    }
  });

  it("returns empty items and zeroed buckets when there is no stock", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const response = await aging(app, `?asOf=${encodeURIComponent(asOf)}`);
      expect(response.statusCode).toBe(200);
      expect(response.json().items).toEqual([]);
      expect(response.json().summary).toEqual([
        { bucket: "0-30", qtyOnHand: 0, available: 0 },
        { bucket: "31-60", qtyOnHand: 0, available: 0 },
        { bucket: "61-90", qtyOnHand: 0, available: 0 },
        { bucket: "90+", qtyOnHand: 0, available: 0 },
      ]);
    } finally {
      await app.close();
    }
  });

  it("validates the query and requires warehouse:read", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, { permissions: [] });
    try {
      expect((await aging(app, "?asOf=11/12/2026")).statusCode).toBe(400);
      expect((await aging(app, "?warehouseId=nope")).statusCode).toBe(400);
      const forbidden = await aging(readOnly, `?asOf=${encodeURIComponent(asOf)}`);
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json().error.code).toBe("FORBIDDEN");
    } finally {
      await app.close();
      await readOnly.close();
    }
  });
});
