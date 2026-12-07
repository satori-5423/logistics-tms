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

interface Fixture {
  tenantId: string;
  warehouseId: string;
  otherWarehouseId: string;
}

function newFixture(): Fixture {
  return { tenantId: newTenant(), warehouseId: randomUUID(), otherWarehouseId: randomUUID() };
}

function createContext(fixtures: Fixture[]): ModuleContext {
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
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-16T04:00:00.000Z") },
    config,
    ports: { mdm, audit } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  fixtures: Fixture[],
  tenantId: string,
  permissions: Permission[] = ["warehouse:read"],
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

async function insertLocation(input: {
  tenantId: string;
  warehouseId: string;
  code: string;
  name?: string;
  zone: string;
  capacity?: number | null;
  active?: boolean;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.location
       (id, tenant_id, warehouse_id, code, name, zone, capacity, active)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      input.tenantId,
      input.warehouseId,
      input.code,
      input.name ?? `Location ${input.code}`,
      input.zone,
      input.capacity ?? null,
      input.active ?? true,
    ],
  );
  return id;
}

async function insertStock(input: {
  tenantId: string;
  warehouseId: string;
  locationId: string | null;
  quantity: number;
}): Promise<void> {
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, location_id, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      randomUUID(),
      input.tenantId,
      input.warehouseId,
      randomUUID(),
      randomUUID(),
      input.locationId,
      input.quantity,
    ],
  );
}

function capacity(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/warehouse-capacity${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("warehouse capacity report", () => {
  it("reports per-location usage, null/zero capacity and totals", async () => {
    const fixture = newFixture();
    const a = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "A",
      zone: "COLD",
      capacity: 100,
    });
    const b = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "B",
      zone: "DRY",
      capacity: 50,
    });
    const c = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "C",
      zone: "COLD",
      capacity: null,
    });
    const d = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "D",
      zone: "COLD",
      capacity: 0,
    });
    const inactive = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "E",
      zone: "DRY",
      capacity: 20,
      active: false,
    });
    const f = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      code: "F",
      zone: "COLD",
      capacity: 20,
    });

    await insertStock({ ...fixture, locationId: a, quantity: 20 });
    await insertStock({ ...fixture, locationId: a, quantity: 10 });
    await insertStock({ ...fixture, locationId: b, quantity: 60 });
    await insertStock({ ...fixture, locationId: c, quantity: 10 });
    await insertStock({ ...fixture, locationId: d, quantity: 5 });
    await insertStock({ ...fixture, locationId: inactive, quantity: 2 });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      locationId: f,
      quantity: 5,
    });
    await insertStock({ ...fixture, locationId: null, quantity: 5 });
    await insertStock({ ...fixture, locationId: null, quantity: 2 });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      locationId: null,
      quantity: 3,
    });

    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const response = await capacity(app);
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.items).toHaveLength(6);
      expect(body.totals).toEqual({
        capacity: 190,
        usedUnits: 112,
        remaining: 78,
        utilization: 0.5895,
        unassignedUnits: 10,
      });

      const sorted = [...body.items].sort(
        (x: { warehouseId: string; code: string }, y: { warehouseId: string; code: string }) =>
          x.warehouseId.localeCompare(y.warehouseId) || x.code.localeCompare(y.code),
      );
      expect(body.items).toEqual(sorted);

      const byCode = Object.fromEntries(
        body.items.map((item: { code: string }) => [item.code, item]),
      );
      expect(byCode.A).toMatchObject({
        capacity: 100,
        usedUnits: 30,
        remaining: 70,
        utilization: 0.3,
        active: true,
        zone: "COLD",
      });
      expect(byCode.B).toMatchObject({
        capacity: 50,
        usedUnits: 60,
        remaining: -10,
        utilization: 1.2,
      });
      expect(byCode.C).toMatchObject({ capacity: null, usedUnits: 10, remaining: null, utilization: null });
      expect(byCode.D).toMatchObject({ capacity: 0, usedUnits: 5, remaining: -5, utilization: null });
      expect(byCode.E).toMatchObject({ active: false, usedUnits: 2 });
      expect(byCode.F).toMatchObject({ usedUnits: 5 });
    } finally {
      await app.close();
    }
  });

  it("filters by zone and warehouse, keeping unassigned stock in the warehouse scope", async () => {
    const fixture = newFixture();
    const cold = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "A",
      zone: "COLD",
      capacity: 100,
    });
    const dry = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "B",
      zone: "DRY",
      capacity: 50,
    });
    const coldNull = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "C",
      zone: "COLD",
      capacity: null,
    });
    const other = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      code: "D",
      zone: "COLD",
      capacity: 20,
    });
    await insertStock({ ...fixture, locationId: cold, quantity: 30 });
    await insertStock({ ...fixture, locationId: dry, quantity: 60 });
    await insertStock({ ...fixture, locationId: coldNull, quantity: 10 });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      locationId: other,
      quantity: 5,
    });
    await insertStock({ ...fixture, locationId: null, quantity: 7 });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      locationId: null,
      quantity: 3,
    });

    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const colds = await capacity(
        app,
        `?warehouseId=${fixture.warehouseId}&zone=COLD`,
      );
      expect(colds.statusCode).toBe(200);
      expect(colds.json().items.map((item: { code: string }) => item.code)).toEqual(["A", "C"]);
      expect(colds.json().totals).toEqual({
        capacity: 100,
        usedUnits: 40,
        remaining: 60,
        utilization: 0.4,
        unassignedUnits: 7,
      });

      const first = await capacity(app, `?warehouseId=${fixture.warehouseId}`);
      expect(first.json().items.map((item: { code: string }) => item.code)).toEqual(["A", "B", "C"]);
      expect(first.json().totals).toMatchObject({
        capacity: 150,
        usedUnits: 100,
        remaining: 50,
        unassignedUnits: 7,
      });

      const second = await capacity(app, `?warehouseId=${fixture.otherWarehouseId}`);
      expect(second.json().items.map((item: { code: string }) => item.code)).toEqual(["D"]);
      expect(second.json().totals).toMatchObject({
        capacity: 20,
        usedUnits: 5,
        remaining: 15,
        unassignedUnits: 3,
      });

      expect((await capacity(app, `?warehouseId=${randomUUID()}`)).statusCode).toBe(404);
      expect((await capacity(app, "?warehouseId=nope")).statusCode).toBe(400);
      expect((await capacity(app, "?zone=")).statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("returns zero totals for empty tenants and isolates tenants", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const empty = newFixture();
    const fixtures = [fixture, other, empty];
    const location = await insertLocation({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      code: "A",
      zone: "COLD",
      capacity: 10,
    });
    await insertStock({ ...fixture, locationId: location, quantity: 4 });
    await insertStock({ ...fixture, locationId: null, quantity: 2 });
    const otherLocation = await insertLocation({
      tenantId: other.tenantId,
      warehouseId: other.warehouseId,
      code: "B",
      zone: "COLD",
      capacity: 20,
    });
    await insertStock({ ...other, locationId: otherLocation, quantity: 10 });
    await insertStock({ ...other, locationId: null, quantity: 5 });

    const app = await buildApp(fixtures, fixture.tenantId);
    const otherApp = await buildApp(fixtures, other.tenantId);
    const emptyApp = await buildApp(fixtures, empty.tenantId);
    const noRead = await buildApp(fixtures, fixture.tenantId, []);
    try {
      const own = await capacity(app);
      expect(own.json().items.map((item: { locationId: string }) => item.locationId)).toEqual([location]);
      expect(own.json().totals.unassignedUnits).toBe(2);

      const theirs = await capacity(otherApp);
      expect(theirs.json().items.map((item: { locationId: string }) => item.locationId)).toEqual([
        otherLocation,
      ]);
      expect(theirs.json().totals.unassignedUnits).toBe(5);

      const emptyBody = (await capacity(emptyApp)).json();
      expect(emptyBody.items).toEqual([]);
      expect(emptyBody.totals).toEqual({
        capacity: 0,
        usedUnits: 0,
        remaining: 0,
        utilization: null,
        unassignedUnits: 0,
      });

      expect((await capacity(noRead)).statusCode).toBe(403);
    } finally {
      await app.close();
      await otherApp.close();
      await emptyApp.close();
      await noRead.close();
    }
  });
});
