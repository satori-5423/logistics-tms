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
  otherWarehouseId: string;
  itemId: string;
  itemName: string;
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    otherWarehouseId: randomUUID(),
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
  batch?: string;
  quantity?: number;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      input.tenantId,
      input.warehouseId,
      input.itemId,
      input.batch ?? "",
      input.quantity ?? 5,
    ],
  );
  return id;
}

function createLocation(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/locations", payload });
}

function updateLocation(app: App, id: string, payload: Record<string, unknown>) {
  return app.inject({ method: "PATCH", url: `/api/v1/inbound/locations/${id}`, payload });
}

function listLocations(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/locations${query}` });
}

function assignLocation(app: App, stockId: string, locationId: string | null) {
  return app.inject({
    method: "POST",
    url: `/api/v1/inbound/stock/${stockId}/location`,
    payload: { locationId },
  });
}

function listStock(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/stock${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("locations and putaway", () => {
  it("creates, lists and updates locations", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createLocation(app, {
        warehouseId: fixture.warehouseId,
        code: "  A-01  ",
        name: "  Aisle 1  ",
        zone: "COLD",
        capacity: 100,
      });
      expect(created.statusCode).toBe(201);
      const location = created.json();
      expect(location).toMatchObject({
        warehouseId: fixture.warehouseId,
        code: "A-01",
        name: "Aisle 1",
        zone: "COLD",
        capacity: 100,
        active: true,
      });

      const duplicate = await createLocation(app, {
        warehouseId: fixture.warehouseId,
        code: "A-01",
        name: "Duplicate",
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe("CONFLICT");

      expect(
        (await createLocation(app, {
          warehouseId: fixture.otherWarehouseId,
          code: "A-01",
          name: "Same code other warehouse",
        })).statusCode,
      ).toBe(201);
      expect(
        (await createLocation(app, { warehouseId: randomUUID(), code: "A-02", name: "Unknown" }))
          .statusCode,
      ).toBe(404);

      const list = await listLocations(app, `?warehouseId=${fixture.warehouseId}`);
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);

      const updated = await updateLocation(app, location.id, {
        code: "A-01B",
        name: "Aisle 1B",
        zone: "DRY",
        capacity: 20,
      });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({
        code: "A-01B",
        name: "Aisle 1B",
        zone: "DRY",
        capacity: 20,
        active: true,
      });

      const clearedCapacity = await updateLocation(app, location.id, { capacity: null });
      expect(clearedCapacity.statusCode).toBe(200);
      expect(clearedCapacity.json().capacity).toBeNull();

      const second = await createLocation(app, {
        warehouseId: fixture.warehouseId,
        code: "A-02",
        name: "Aisle 2",
      });
      expect(
        (await updateLocation(app, second.json().id, { code: "A-01B" })).statusCode,
      ).toBe(409);

      const archived = await updateLocation(app, location.id, { active: false });
      expect(archived.statusCode).toBe(200);
      expect(archived.json().active).toBe(false);

      expect((await updateLocation(app, randomUUID(), { name: "Missing" })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("assigns and clears a stock location and filters stock by location", async () => {
    const fixture = newFixture();
    const firstStock = await insertStock({
      ...fixture,
      itemId: fixture.itemId,
      batch: "B1",
      quantity: 5,
    });
    await insertStock({ ...fixture, itemId: fixture.itemId, batch: "B2", quantity: 3 });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const location = await createLocation(app, {
        warehouseId: fixture.warehouseId,
        code: "A-01",
        name: "Aisle 1",
      });
      const locationId = location.json().id;

      const assigned = await assignLocation(app, firstStock, locationId);
      expect(assigned.statusCode).toBe(200);
      expect(assigned.json()).toEqual({ stockId: firstStock, locationId });

      const received = await app.inject({
        method: "POST",
        url: "/api/v1/stock/receive",
        payload: {
          warehouseId: fixture.warehouseId,
          itemId: fixture.itemId,
          quantity: 1,
          batch: "B1",
        },
      });
      expect(received.statusCode).toBe(201);
      expect(received.json()).toMatchObject({ id: firstStock, locationId });

      const filtered = await listStock(app, `?locationId=${locationId}`);
      expect(filtered.statusCode).toBe(200);
      expect(filtered.json().items).toHaveLength(1);
      expect(filtered.json().items[0]).toMatchObject({
        id: firstStock,
        locationId,
      });

      const byWarehouse = await listStock(app, `?warehouseId=${fixture.warehouseId}`);
      expect(byWarehouse.json().items).toHaveLength(2);
      const assignedLine = byWarehouse
        .json()
        .items.find((item: { id: string }) => item.id === firstStock);
      const unassignedLine = byWarehouse
        .json()
        .items.find((item: { id: string }) => item.id !== firstStock);
      expect(assignedLine.locationId).toBe(locationId);
      expect(unassignedLine.locationId).toBeNull();

      const cleared = await assignLocation(app, firstStock, null);
      expect(cleared.statusCode).toBe(200);
      expect(cleared.json()).toEqual({ stockId: firstStock, locationId: null });
      expect((await listStock(app, `?locationId=${locationId}`)).json().items).toEqual([]);
      const afterClear = await listStock(app, `?warehouseId=${fixture.warehouseId}`);
      expect(
        afterClear.json().items.find((item: { id: string }) => item.id === firstStock).locationId,
      ).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("rejects cross-warehouse, archived, cross-tenant and unknown assignments", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const stockId = await insertStock({ ...fixture, itemId: fixture.itemId });
    const app = await buildApp([fixture, other], fixture.tenantId);
    const otherApp = await buildApp([fixture, other], other.tenantId);
    try {
      const crossWarehouse = await createLocation(app, {
        warehouseId: fixture.otherWarehouseId,
        code: "W2-01",
        name: "Other warehouse",
      });
      const rejected = await assignLocation(app, stockId, crossWarehouse.json().id);
      expect(rejected.statusCode).toBe(422);
      expect(rejected.json().error.code).toBe("UNPROCESSABLE");
      expect(rejected.json().error.details).toMatchObject({
        stockWarehouseId: fixture.warehouseId,
        locationWarehouseId: fixture.otherWarehouseId,
      });

      const archived = await createLocation(app, {
        warehouseId: fixture.warehouseId,
        code: "OLD",
        name: "Old",
      });
      await updateLocation(app, archived.json().id, { active: false });
      expect((await assignLocation(app, stockId, archived.json().id)).statusCode).toBe(422);

      const otherLocation = await createLocation(otherApp, {
        warehouseId: other.warehouseId,
        code: "B-01",
        name: "Other tenant",
      });
      expect((await assignLocation(app, stockId, otherLocation.json().id)).statusCode).toBe(404);
      expect((await assignLocation(otherApp, stockId, otherLocation.json().id)).statusCode).toBe(404);
      expect((await assignLocation(app, randomUUID(), null)).statusCode).toBe(404);
    } finally {
      await app.close();
      await otherApp.close();
    }
  });

  it("scopes locations and stock by tenant", async () => {
    const fixtureA = newFixture();
    const fixtureB = newFixture();
    await insertStock({ ...fixtureA, itemId: fixtureA.itemId });
    const appA = await buildApp([fixtureA, fixtureB], fixtureA.tenantId);
    const appB = await buildApp([fixtureA, fixtureB], fixtureB.tenantId);
    try {
      const created = await createLocation(appA, {
        warehouseId: fixtureA.warehouseId,
        code: "A-01",
        name: "Aisle 1",
      });
      expect(created.statusCode).toBe(201);

      expect((await listLocations(appB)).json().items).toEqual([]);
      expect((await listStock(appB, `?warehouseId=${fixtureA.warehouseId}`)).json().items).toEqual([]);
      expect((await listLocations(appA)).json().items).toHaveLength(1);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("validates payloads and requires warehouse permissions", async () => {
    const fixture = newFixture();
    const stockId = await insertStock({ ...fixture, itemId: fixture.itemId });
    const app = await buildApp([fixture], fixture.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    const noRead = await buildApp([fixture], fixture.tenantId, []);
    try {
      expect(
        (await createLocation(app, { warehouseId: fixture.warehouseId, code: " ", name: "A" }))
          .statusCode,
      ).toBe(400);
      expect(
        (await createLocation(app, {
          warehouseId: fixture.warehouseId,
          code: "NEG",
          name: "Negative",
          capacity: -1,
        })).statusCode,
      ).toBe(400);
      expect(
        (await createLocation(app, { warehouseId: fixture.warehouseId, code: "A", name: "" }))
          .statusCode,
      ).toBe(400);
      expect((await updateLocation(app, randomUUID(), {})).statusCode).toBe(400);
      expect((await assignLocation(app, stockId, "not-a-uuid" as unknown as string)).statusCode).toBe(400);
      expect(
        (await app.inject({
          method: "POST",
          url: `/api/v1/inbound/stock/${stockId}/location`,
          payload: {},
        })).statusCode,
      ).toBe(400);
      expect((await listLocations(app, "?warehouseId=nope")).statusCode).toBe(400);

      expect(
        (await createLocation(readOnly, {
          warehouseId: fixture.warehouseId,
          code: "RO",
          name: "Read only",
        })).statusCode,
      ).toBe(403);
      const location = await createLocation(app, {
        warehouseId: fixture.warehouseId,
        code: "A-01",
        name: "Aisle",
      });
      expect(
        (await updateLocation(readOnly, location.json().id, { active: false })).statusCode,
      ).toBe(403);
      expect((await assignLocation(readOnly, stockId, location.json().id)).statusCode).toBe(403);
      expect((await listLocations(noRead)).statusCode).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
      await noRead.close();
    }
  });
});
