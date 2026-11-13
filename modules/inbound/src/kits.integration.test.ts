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

interface ItemFixture {
  id: string;
  name: string;
}

interface Fixture {
  tenantId: string;
  warehouseId: string;
  kit: ItemFixture;
  components: ItemFixture[];
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    kit: { id: randomUUID(), name: "Kit" },
    components: [
      { id: randomUUID(), name: "Component A" },
      { id: randomUUID(), name: "Component B" },
    ],
  };
}

function itemNames(fixtures: Fixture[], tenantId: string, ids: string[]): Map<string, string> {
  const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
  const wanted = new Set(ids);
  const names = new Map<string, string>();
  if (fixture && wanted.has(fixture.kit.id)) names.set(fixture.kit.id, fixture.kit.name);
  for (const component of fixture?.components ?? []) {
    if (wanted.has(component.id)) names.set(component.id, component.name);
  }
  return names;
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
      if (!fixture) return null;
      const item =
        fixture.kit.id === itemId
          ? fixture.kit
          : fixture.components.find((component) => component.id === itemId);
      return item
        ? {
            id: item.id,
            sku: item.name,
            name: item.name,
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
  quantity: number;
}): Promise<void> {
  await pool.query(
    `insert into inbound.stock (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
     values ($1, $2, $3, $4, '', $5)`,
    [randomUUID(), input.tenantId, input.warehouseId, input.itemId, input.quantity],
  );
}

function createKit(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/kits", payload });
}

function updateKit(app: App, id: string, payload: Record<string, unknown>) {
  return app.inject({ method: "PATCH", url: `/api/v1/inbound/kits/${id}`, payload });
}

function operate(app: App, id: string, action: "assemble" | "disassemble", payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: `/api/v1/inbound/kits/${id}/${action}`, payload });
}

function listKits(app: App) {
  return app.inject({ method: "GET", url: "/api/v1/inbound/kits" });
}

async function stockByItem(app: App, warehouseId: string): Promise<Map<string, number>> {
  const response = await app.inject({ method: "GET", url: `/api/v1/stock?warehouseId=${warehouseId}` });
  return new Map(
    response
      .json()
      .items.map((item: { itemId: string; qtyOnHand: number }) => [item.itemId, item.qtyOnHand]),
  );
}

function kitPayload(fixture: Fixture, components = [
  { itemId: fixture.components[0]!.id, quantity: 2 },
  { itemId: fixture.components[1]!.id, quantity: 1 },
]) {
  return { kitItemId: fixture.kit.id, components };
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("kits", () => {
  it("creates, lists and updates kit definitions", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createKit(app, kitPayload(fixture));
      expect(created.statusCode).toBe(201);
      const kit = created.json();
      expect(kit).toMatchObject({ kitItemId: fixture.kit.id, kitItemName: "Kit" });
      expect(kit.components).toHaveLength(2);
      expect(
        kit.components.find(
          (component: { itemId: string }) => component.itemId === fixture.components[0]!.id,
        ),
      ).toMatchObject({
        itemId: fixture.components[0]!.id,
        itemName: "Component A",
        quantity: 2,
      });

      const list = await listKits(app);
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);
      expect(list.json().items[0].components).toHaveLength(2);

      const duplicate = await createKit(app, kitPayload(fixture));
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe("CONFLICT");

      const unknownKitItem = await createKit(app, { ...kitPayload(fixture), kitItemId: randomUUID() });
      expect(unknownKitItem.statusCode).toBe(404);
      const unknownComponent = await createKit(app, {
        ...kitPayload(fixture),
        components: [{ itemId: randomUUID(), quantity: 1 }],
      });
      expect(unknownComponent.statusCode).toBe(404);

      const updated = await updateKit(app, kit.id, {
        components: [{ itemId: fixture.components[0]!.id, quantity: 3 }],
      });
      expect(updated.statusCode).toBe(200);
      expect(updated.json().components).toEqual([
        { itemId: fixture.components[0]!.id, itemName: "Component A", quantity: 3 },
      ]);

      const duplicateComponents = await updateKit(app, kit.id, {
        components: [
          { itemId: fixture.components[0]!.id, quantity: 1 },
          { itemId: fixture.components[0]!.id, quantity: 2 },
        ],
      });
      expect(duplicateComponents.statusCode).toBe(400);
      const missingKit = await updateKit(app, randomUUID(), {
        components: [{ itemId: fixture.components[0]!.id, quantity: 1 }],
      });
      expect(missingKit.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("assembles kits, consumes components and produces the kit item", async () => {
    const fixture = newFixture();
    await insertStock({ ...fixture, itemId: fixture.components[0]!.id, quantity: 10 });
    await insertStock({ ...fixture, itemId: fixture.components[1]!.id, quantity: 10 });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createKit(app, kitPayload(fixture));
      const kitId = created.json().id;

      const assembled = await operate(app, kitId, "assemble", {
        warehouseId: fixture.warehouseId,
        quantity: 2,
      });
      expect(assembled.statusCode).toBe(200);
      expect(assembled.json()).toMatchObject({ warehouseId: fixture.warehouseId, quantity: 2 });

      let stock = await stockByItem(app, fixture.warehouseId);
      expect(stock.get(fixture.components[0]!.id)).toBe(6);
      expect(stock.get(fixture.components[1]!.id)).toBe(8);
      expect(stock.get(fixture.kit.id)).toBe(2);

      expect(
        (await operate(app, kitId, "assemble", { warehouseId: fixture.warehouseId, quantity: 1 }))
          .statusCode,
      ).toBe(200);
      stock = await stockByItem(app, fixture.warehouseId);
      expect(stock.get(fixture.components[0]!.id)).toBe(4);
      expect(stock.get(fixture.components[1]!.id)).toBe(7);
      expect(stock.get(fixture.kit.id)).toBe(3);

      const tooMany = await operate(app, kitId, "assemble", {
        warehouseId: fixture.warehouseId,
        quantity: 100,
      });
      expect(tooMany.statusCode).toBe(422);
      expect(tooMany.json().error.code).toBe("UNPROCESSABLE");
      stock = await stockByItem(app, fixture.warehouseId);
      expect(stock.get(fixture.components[0]!.id)).toBe(4);
      expect(stock.get(fixture.components[1]!.id)).toBe(7);
      expect(stock.get(fixture.kit.id)).toBe(3);
    } finally {
      await app.close();
    }
  });

  it("rolls back component consumption when another component is short", async () => {
    const fixture = newFixture();
    await insertStock({ ...fixture, itemId: fixture.components[0]!.id, quantity: 10 });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createKit(app, kitPayload(fixture));
      const response = await operate(app, created.json().id, "assemble", {
        warehouseId: fixture.warehouseId,
        quantity: 1,
      });
      expect(response.statusCode).toBe(422);
      expect(response.json().error.details).toMatchObject({ itemId: fixture.components[1]!.id });

      const stock = await stockByItem(app, fixture.warehouseId);
      expect(stock.get(fixture.components[0]!.id)).toBe(10);
      expect(stock.has(fixture.kit.id)).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("disassembles kits and rejects when the kit item is short", async () => {
    const fixture = newFixture();
    await insertStock({ ...fixture, itemId: fixture.components[0]!.id, quantity: 10 });
    await insertStock({ ...fixture, itemId: fixture.components[1]!.id, quantity: 10 });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createKit(app, kitPayload(fixture));
      const kitId = created.json().id;
      expect(
        (await operate(app, kitId, "assemble", { warehouseId: fixture.warehouseId, quantity: 2 }))
          .statusCode,
      ).toBe(200);

      const disassembled = await operate(app, kitId, "disassemble", {
        warehouseId: fixture.warehouseId,
        quantity: 1,
      });
      expect(disassembled.statusCode).toBe(200);
      let stock = await stockByItem(app, fixture.warehouseId);
      expect(stock.get(fixture.kit.id)).toBe(1);
      expect(stock.get(fixture.components[0]!.id)).toBe(8);
      expect(stock.get(fixture.components[1]!.id)).toBe(9);

      const tooMany = await operate(app, kitId, "disassemble", {
        warehouseId: fixture.warehouseId,
        quantity: 5,
      });
      expect(tooMany.statusCode).toBe(422);
      expect(tooMany.json().error.details).toMatchObject({ itemId: fixture.kit.id });

      expect(
        (await operate(app, kitId, "disassemble", { warehouseId: fixture.warehouseId, quantity: 1 }))
          .statusCode,
      ).toBe(200);
      stock = await stockByItem(app, fixture.warehouseId);
      expect(stock.get(fixture.kit.id)).toBe(0);
      expect(stock.get(fixture.components[0]!.id)).toBe(10);
      expect(stock.get(fixture.components[1]!.id)).toBe(10);
    } finally {
      await app.close();
    }
  });

  it("scopes kits by tenant", async () => {
    const fixtureA = newFixture();
    const fixtureB = newFixture();
    const appA = await buildApp([fixtureA, fixtureB], fixtureA.tenantId);
    const appB = await buildApp([fixtureA, fixtureB], fixtureB.tenantId);
    try {
      const created = await createKit(appA, kitPayload(fixtureA));
      expect(created.statusCode).toBe(201);
      const kitId = created.json().id;

      expect((await listKits(appB)).json().items).toEqual([]);
      expect(
        (await updateKit(appB, kitId, {
          components: [{ itemId: fixtureB.components[0]!.id, quantity: 1 }],
        })).statusCode,
      ).toBe(404);
      expect(
        (await operate(appB, kitId, "assemble", { warehouseId: fixtureA.warehouseId, quantity: 1 }))
          .statusCode,
      ).toBe(404);
      expect(
        (await operate(appB, kitId, "disassemble", { warehouseId: fixtureA.warehouseId, quantity: 1 }))
          .statusCode,
      ).toBe(404);
      expect((await listKits(appA)).json().items).toHaveLength(1);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("validates payloads, warehouses and permissions", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      const created = await createKit(app, kitPayload(fixture));
      const kitId = created.json().id;

      expect(
        (await operate(app, kitId, "assemble", { warehouseId: fixture.warehouseId, quantity: 0 }))
          .statusCode,
      ).toBe(400);
      expect(
        (await operate(app, kitId, "assemble", { warehouseId: randomUUID(), quantity: 1 })).statusCode,
      ).toBe(404);
      expect(
        (await operate(app, kitId, "assemble", { warehouseId: fixture.warehouseId })).statusCode,
      ).toBe(400);

      expect((await createKit(readOnly, kitPayload(fixture))).statusCode).toBe(403);
      expect((await updateKit(readOnly, kitId, { components: [] })).statusCode).toBe(403);
      expect(
        (await operate(readOnly, kitId, "assemble", { warehouseId: fixture.warehouseId, quantity: 1 }))
          .statusCode,
      ).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
    }
  });
});
