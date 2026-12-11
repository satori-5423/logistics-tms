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

interface TenantFixture {
  tenantId: string;
  warehouseId: string;
  items: ItemFixture[];
}

function newFixture(itemNames: string[]): TenantFixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    items: itemNames.map((name) => ({ id: randomUUID(), name })),
  };
}

function itemNames(fixtures: TenantFixture[], tenantId: string, ids: string[]): Map<string, string> {
  const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
  const wanted = new Set(ids);
  const names = new Map<string, string>();
  for (const item of fixture?.items ?? []) {
    if (wanted.has(item.id)) names.set(item.id, item.name);
  }
  return names;
}

function createContext(fixtures: TenantFixture[]): ModuleContext {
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
      const item = fixture?.items.find((entry) => entry.id === itemId);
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
    clock: { now: () => new Date() },
    config,
    ports: { stock, mdm, audit } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  fixtures: TenantFixture[],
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

function createRule(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/replenishment-rules", payload });
}

function patchRule(app: App, id: string, payload: Record<string, unknown>) {
  return app.inject({ method: "PATCH", url: `/api/v1/inbound/replenishment-rules/${id}`, payload });
}

function archiveRule(app: App, id: string) {
  return app.inject({ method: "PATCH", url: `/api/v1/inbound/replenishment-rules/${id}/archive` });
}

function listRules(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/replenishment-rules${query}` });
}

function suggestions(app: App, warehouseId?: string) {
  const url = warehouseId
    ? `/api/v1/inbound/replenishment/suggestions?warehouseId=${warehouseId}`
    : "/api/v1/inbound/replenishment/suggestions";
  return app.inject({ method: "GET", url });
}

async function seedStock(input: {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  onHand: number;
  allocated?: number;
}) {
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand, qty_allocated)
     values ($1, $2, $3, $4, '', $5, $6)`,
    [randomUUID(), input.tenantId, input.warehouseId, input.itemId, input.onHand, input.allocated ?? 0],
  );
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("replenishment rules", () => {
  it("creates, lists, updates and archives rules", async () => {
    const fixture = newFixture(["Item A", "Item B"]);
    const [itemA] = fixture.items;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createRule(app, {
        warehouseId: fixture.warehouseId,
        itemId: itemA!.id,
        minQty: 5,
        maxQty: 20,
      });
      expect(created.statusCode).toBe(201);
      const rule = created.json();
      expect(rule).toMatchObject({
        warehouseId: fixture.warehouseId,
        itemId: itemA!.id,
        itemName: "Item A",
        minQty: 5,
        maxQty: 20,
        active: true,
      });

      const duplicate = await createRule(app, {
        warehouseId: fixture.warehouseId,
        itemId: itemA!.id,
        minQty: 1,
        maxQty: 2,
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe("CONFLICT");

      const unknownWarehouse = await createRule(app, {
        warehouseId: randomUUID(),
        itemId: itemA!.id,
        minQty: 1,
        maxQty: 2,
      });
      expect(unknownWarehouse.statusCode).toBe(404);

      const unknownItem = await createRule(app, {
        warehouseId: fixture.warehouseId,
        itemId: randomUUID(),
        minQty: 1,
        maxQty: 2,
      });
      expect(unknownItem.statusCode).toBe(404);

      const list = await listRules(app, `?warehouseId=${fixture.warehouseId}`);
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);
      expect(list.json().items[0].itemName).toBe("Item A");

      const updated = await patchRule(app, rule.id, { minQty: 4, maxQty: 8 });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ minQty: 4, maxQty: 8, active: true });

      const invalidRange = await patchRule(app, rule.id, { minQty: 9 });
      expect(invalidRange.statusCode).toBe(400);
      expect(invalidRange.json().error.code).toBe("VALIDATION_FAILED");

      const archived = await archiveRule(app, rule.id);
      expect(archived.statusCode).toBe(200);
      expect(archived.json().active).toBe(false);
      const archivedAgain = await archiveRule(app, rule.id);
      expect(archivedAgain.statusCode).toBe(200);
      expect(archivedAgain.json().active).toBe(false);

      expect((await listRules(app, "?active=true")).json().items).toEqual([]);
      expect((await listRules(app, "?active=false")).json().items).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("scopes rules by tenant", async () => {
    const fixtureA = newFixture(["Item A"]);
    const fixtureB = newFixture(["Item B"]);
    const appA = await buildApp([fixtureA, fixtureB], fixtureA.tenantId);
    const appB = await buildApp([fixtureA, fixtureB], fixtureB.tenantId);
    try {
      const created = await createRule(appA, {
        warehouseId: fixtureA.warehouseId,
        itemId: fixtureA.items[0]!.id,
        minQty: 5,
        maxQty: 10,
      });
      expect(created.statusCode).toBe(201);
      const id = created.json().id;

      expect((await listRules(appB, `?warehouseId=${fixtureA.warehouseId}`)).json().items).toEqual([]);
      expect((await patchRule(appB, id, { minQty: 1 })).statusCode).toBe(404);
      expect((await archiveRule(appB, id)).statusCode).toBe(404);
      expect((await suggestions(appB, fixtureA.warehouseId)).json().items).toEqual([]);

      expect((await listRules(appA, `?warehouseId=${fixtureA.warehouseId}`)).json().items).toHaveLength(1);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("suggests replenishment for items below their minimum", async () => {
    const fixture = newFixture(["Below", "Enough", "No stock", "Archived"]);
    const [below, enough, noStock, archivedItem] = fixture.items;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const belowRule = await createRule(app, {
        warehouseId: fixture.warehouseId,
        itemId: below!.id,
        minQty: 5,
        maxQty: 20,
      });
      expect(belowRule.statusCode).toBe(201);
      await createRule(app, {
        warehouseId: fixture.warehouseId,
        itemId: enough!.id,
        minQty: 5,
        maxQty: 12,
      });
      await createRule(app, {
        warehouseId: fixture.warehouseId,
        itemId: noStock!.id,
        minQty: 2,
        maxQty: 10,
      });
      const archivedRule = await createRule(app, {
        warehouseId: fixture.warehouseId,
        itemId: archivedItem!.id,
        minQty: 10,
        maxQty: 20,
      });
      expect((await archiveRule(app, archivedRule.json().id)).statusCode).toBe(200);

      await seedStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: below!.id,
        onHand: 10,
        allocated: 6,
      });
      await seedStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: enough!.id,
        onHand: 8,
      });
      await seedStock({
        tenantId: fixture.tenantId,
        warehouseId: fixture.warehouseId,
        itemId: archivedItem!.id,
        onHand: 0,
      });

      const response = await suggestions(app, fixture.warehouseId);
      expect(response.statusCode).toBe(200);
      const items = response.json().items;
      expect(items).toHaveLength(2);
      expect(items[0]).toMatchObject({
        ruleId: belowRule.json().id,
        itemId: below!.id,
        itemName: "Below",
        minQty: 5,
        maxQty: 20,
        availableQty: 4,
        suggestedQty: 16,
      });
      expect(items[1]).toMatchObject({
        itemId: noStock!.id,
        availableQty: 0,
        suggestedQty: 10,
      });

      expect((await suggestions(app)).statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("requires warehouse:write for mutations", async () => {
    const fixture = newFixture(["Item A"]);
    const app = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      const payload = { warehouseId: fixture.warehouseId, itemId: fixture.items[0]!.id, minQty: 1, maxQty: 2 };
      const created = await createRule(app, payload);
      expect(created.statusCode).toBe(403);
      expect(created.json().error.code).toBe("FORBIDDEN");
      expect((await patchRule(app, randomUUID(), { minQty: 1 })).statusCode).toBe(403);
      expect((await archiveRule(app, randomUUID())).statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});
