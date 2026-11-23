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
  const stock = new StockService(pool, async (tenantId, ids) => itemNames(fixtures, tenantId, ids));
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
      const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
      return fixture && fixture.itemId === itemId
        ? {
            id: fixture.itemId,
            sku: "SKU-1",
            name: fixture.itemName,
            unit: "PCS",
            weightKg: 1,
            volumeM3: 0.1,
            batchTracked: true,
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
  batch: string;
  quantity: number;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6)`,
    [id, input.tenantId, input.warehouseId, input.itemId, input.batch, input.quantity],
  );
  return id;
}

function createLocation(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/locations", payload });
}

function updateLocation(app: App, id: string, payload: Record<string, unknown>) {
  return app.inject({ method: "PATCH", url: `/api/v1/inbound/locations/${id}`, payload });
}

function assignLocation(app: App, stockId: string, locationId: string | null) {
  return app.inject({
    method: "POST",
    url: `/api/v1/inbound/stock/${stockId}/location`,
    payload: { locationId },
  });
}

function putZone(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "PUT", url: "/api/v1/inbound/item-zones", payload });
}

function listZones(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/item-zones${query}` });
}

function deleteZone(app: App, itemId: string) {
  return app.inject({ method: "DELETE", url: `/api/v1/inbound/item-zones?itemId=${itemId}` });
}

function suggestions(app: App, query: string) {
  return app.inject({ method: "GET", url: `/api/v1/inbound/putaway/suggestions${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("putaway suggestions", () => {
  it("maintains item zone rules", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const app = await buildApp([fixture, other], fixture.tenantId);
    const otherApp = await buildApp([fixture, other], other.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      const created = await putZone(app, { itemId: fixture.itemId, zone: "  COLD  " });
      expect(created.statusCode).toBe(200);
      expect(created.json()).toMatchObject({
        itemId: fixture.itemId,
        itemName: "Widget",
        zone: "COLD",
      });

      const updated = await putZone(app, { itemId: fixture.itemId, zone: "DRY" });
      expect(updated.statusCode).toBe(200);
      expect(updated.json().zone).toBe("DRY");

      const list = await listZones(app, `?itemId=${fixture.itemId}`);
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);
      expect(list.json().items[0]).toMatchObject({ itemId: fixture.itemId, zone: "DRY" });

      expect((await listZones(otherApp)).json().items).toEqual([]);
      expect((await deleteZone(otherApp, fixture.itemId)).statusCode).toBe(404);
      expect((await putZone(app, { itemId: randomUUID(), zone: "COLD" })).statusCode).toBe(404);

      expect((await deleteZone(app, fixture.itemId)).statusCode).toBe(200);
      expect((await deleteZone(app, fixture.itemId)).statusCode).toBe(404);
      expect((await listZones(app)).json().items).toEqual([]);

      expect((await putZone(readOnly, { itemId: fixture.itemId, zone: "COLD" })).statusCode).toBe(403);
      expect((await deleteZone(readOnly, fixture.itemId)).statusCode).toBe(403);
    } finally {
      await app.close();
      await otherApp.close();
      await readOnly.close();
    }
  });

  it("sorts suggestions by zone match, remaining capacity and code", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const make = async (code: string, zone: string, capacity?: number) => {
        const response = await createLocation(app, {
          warehouseId: fixture.warehouseId,
          code,
          name: `Location ${code}`,
          zone,
          ...(capacity === undefined ? {} : { capacity }),
        });
        expect(response.statusCode).toBe(201);
        return response.json().id as string;
      };

      const a = await make("A", "COLD", 10);
      const b = await make("B", "COLD", 5);
      await make("C", "DRY", 100);
      await make("D", "COLD");
      const archived = await make("E", "COLD", 20);
      expect((await updateLocation(app, archived, { active: false })).statusCode).toBe(200);

      const stockA = await insertStock({
        ...fixture,
        batch: "A",
        quantity: 2,
      });
      const stockB = await insertStock({
        ...fixture,
        batch: "B",
        quantity: 4,
      });
      expect((await assignLocation(app, stockA, a)).statusCode).toBe(200);
      expect((await assignLocation(app, stockB, b)).statusCode).toBe(200);

      expect((await putZone(app, { itemId: fixture.itemId, zone: "COLD" })).statusCode).toBe(200);

      const base = `?warehouseId=${fixture.warehouseId}&itemId=${fixture.itemId}`;
      const small = await suggestions(app, `${base}&quantity=2`);
      expect(small.statusCode).toBe(200);
      expect(small.json().items.map((item: { code: string }) => item.code)).toEqual(["A", "D", "C"]);
      expect(small.json().items[0]).toMatchObject({
        locationId: a,
        code: "A",
        zone: "COLD",
        capacity: 10,
        currentUnits: 2,
        remainingCapacity: 8,
        zoneMatch: true,
        score: 1_000_008,
      });
      expect(small.json().items[1]).toMatchObject({
        code: "D",
        capacity: null,
        currentUnits: 0,
        remainingCapacity: null,
        zoneMatch: true,
        score: 1_000_000,
      });
      expect(small.json().items[2]).toMatchObject({
        code: "C",
        zone: "DRY",
        remainingCapacity: 100,
        zoneMatch: false,
        score: 100,
      });
      expect(small.json().items.map((item: { code: string }) => item.code)).not.toContain("B");
      expect(small.json().items.map((item: { code: string }) => item.code)).not.toContain("E");

      const large = await suggestions(app, `${base}&quantity=100`);
      expect(large.json().items.map((item: { code: string }) => item.code)).toEqual(["D", "C"]);

      expect((await deleteZone(app, fixture.itemId)).statusCode).toBe(200);
      const noRule = await suggestions(app, `${base}&quantity=2`);
      expect(noRule.json().items.map((item: { code: string }) => item.code)).toEqual([
        "C",
        "A",
        "D",
      ]);
      expect(noRule.json().items.every((item: { zoneMatch: boolean }) => !item.zoneMatch)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("validates suggestions and scopes them by tenant", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const app = await buildApp([fixture, other], fixture.tenantId);
    const otherApp = await buildApp([fixture, other], other.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      expect(
        (await createLocation(app, {
          warehouseId: fixture.warehouseId,
          code: "A",
          name: "A",
          zone: "COLD",
          capacity: 5,
        })).statusCode,
      ).toBe(201);
      const base = `?warehouseId=${fixture.warehouseId}&itemId=${fixture.itemId}`;

      expect((await suggestions(otherApp, `${base}&quantity=1`)).statusCode).toBe(404);
      expect(
        (await suggestions(app, `?warehouseId=${randomUUID()}&itemId=${fixture.itemId}&quantity=1`))
          .statusCode,
      ).toBe(404);
      expect(
        (await suggestions(app, `?warehouseId=${fixture.warehouseId}&itemId=${randomUUID()}&quantity=1`))
          .statusCode,
      ).toBe(404);
      expect((await suggestions(app, base)).statusCode).toBe(400);
      expect((await suggestions(app, `${base}&quantity=0`)).statusCode).toBe(400);
      expect((await suggestions(app, `${base}&quantity=abc`)).statusCode).toBe(400);

      const suggestionsResponse = await suggestions(readOnly, `${base}&quantity=1`);
      expect(suggestionsResponse.statusCode).toBe(200);
      expect(suggestionsResponse.json().items).toHaveLength(1);
    } finally {
      await app.close();
      await otherApp.close();
      await readOnly.close();
    }
  });
});
