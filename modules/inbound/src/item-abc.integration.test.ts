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

interface ItemFixture {
  id: string;
  name: string;
}

interface Fixture {
  tenantId: string;
  warehouseId: string;
  otherWarehouseId: string;
  items: ItemFixture[];
}

function newFixture(itemNames: string[]): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    otherWarehouseId: randomUUID(),
    items: itemNames.map((name) => ({ id: randomUUID(), name })),
  };
}

function itemNames(fixtures: Fixture[], tenantId: string, ids: string[]): Map<string, string> {
  const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
  const wanted = new Set(ids);
  const names = new Map<string, string>();
  for (const item of fixture?.items ?? []) {
    if (wanted.has(item.id)) names.set(item.id, item.name);
  }
  return names;
}

function createContext(fixtures: Fixture[]): ModuleContext {
  const mdm = {
    itemNames: async (tenantId: string, ids: string[]) => itemNames(fixtures, tenantId, ids),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-12T04:00:00.000Z") },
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

async function insertMovement(input: {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  quantity: number;
  kind?: string;
  daysAgo?: number;
}): Promise<void> {
  await pool.query(
    `insert into inbound.batch_movement
       (id, tenant_id, batch, item_id, warehouse_id, quantity, kind, occurred_at)
     values ($1, $2, '', $3, $4, $5, $6, now() - make_interval(days => $7))`,
    [
      randomUUID(),
      input.tenantId,
      input.itemId,
      input.warehouseId,
      input.quantity,
      input.kind ?? "ALLOCATION_COMMIT",
      input.daysAgo ?? 10,
    ],
  );
}

function abc(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/item-abc${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("item ABC classification", () => {
  it("classifies by descending outbound quantity with 80/95 cumulative thresholds", async () => {
    const fixture = newFixture(["A item", "B item", "C item", "D item", "E item", "No outbound"]);
    const [a, b, c, d, e, noOutbound] = fixture.items;
    await insertMovement({ ...fixture, itemId: a!.id, quantity: -50, kind: "ALLOCATION_COMMIT" });
    await insertMovement({ ...fixture, itemId: b!.id, quantity: -30, kind: "TRANSFER_OUT" });
    await insertMovement({ ...fixture, itemId: c!.id, quantity: -10, kind: "ADJUSTMENT" });
    await insertMovement({ ...fixture, itemId: d!.id, quantity: -6, kind: "CYCLE_COUNT" });
    await insertMovement({ ...fixture, itemId: e!.id, quantity: -4, kind: "KIT_ASSEMBLE_CONSUME" });
    await insertMovement({ ...fixture, itemId: e!.id, quantity: 100, kind: "RECEIVE" });
    await insertMovement({
      ...fixture,
      itemId: noOutbound!.id,
      quantity: 100,
      kind: "RECEIVE",
    });

    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const response = await abc(app, "?days=90");
      expect(response.statusCode).toBe(200);
      const items = response.json().items;
      expect(items).toHaveLength(5);
      expect(items.map((item: { itemId: string }) => item.itemId)).toEqual([
        a!.id,
        b!.id,
        c!.id,
        d!.id,
        e!.id,
      ]);
      expect(items.map((item: { quantity: number }) => item.quantity)).toEqual([50, 30, 10, 6, 4]);
      expect(items.map((item: { share: number }) => item.share)).toEqual([50, 30, 10, 6, 4]);
      expect(items.map((item: { class: string }) => item.class)).toEqual(["A", "A", "B", "B", "C"]);
      expect(items[0]).toMatchObject({ itemName: "A item" });
    } finally {
      await app.close();
    }
  });

  it("filters by warehouse and rolling day window", async () => {
    const fixture = newFixture(["A item", "B item"]);
    const [a, b] = fixture.items;
    await insertMovement({
      ...fixture,
      itemId: a!.id,
      quantity: -10,
      daysAgo: 10,
    });
    await insertMovement({
      ...fixture,
      itemId: a!.id,
      warehouseId: fixture.otherWarehouseId,
      quantity: -20,
      daysAgo: 10,
    });
    await insertMovement({
      ...fixture,
      itemId: a!.id,
      quantity: -100,
      daysAgo: 100,
    });
    await insertMovement({ ...fixture, itemId: b!.id, quantity: -5, daysAgo: 10 });

    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const all = await abc(app, "?days=90");
      expect(all.json().items.map((item: { itemId: string; quantity: number }) => [item.itemId, item.quantity])).toEqual([
        [a!.id, 30],
        [b!.id, 5],
      ]);

      const firstWarehouse = await abc(app, `?days=90&warehouseId=${fixture.warehouseId}`);
      expect(firstWarehouse.json().items.map((item: { itemId: string; quantity: number }) => [item.itemId, item.quantity])).toEqual([
        [a!.id, 10],
        [b!.id, 5],
      ]);

      const secondWarehouse = await abc(
        app,
        `?days=90&warehouseId=${fixture.otherWarehouseId}`,
      );
      expect(secondWarehouse.json().items).toEqual([
        expect.objectContaining({ itemId: a!.id, quantity: 20 }),
      ]);

      const year = await abc(app, "?days=365");
      expect(year.json().items[0]).toMatchObject({ itemId: a!.id, quantity: 130 });

      const oneDay = await abc(app, "?days=1");
      expect(oneDay.json().items).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("isolates tenants and ignores positive movements", async () => {
    const fixture = newFixture(["A item"]);
    const other = newFixture(["Other item"]);
    await insertMovement({ ...fixture, itemId: fixture.items[0]!.id, quantity: -7 });
    await insertMovement({ ...other, itemId: other.items[0]!.id, quantity: -100 });
    await insertMovement({ ...other, itemId: other.items[0]!.id, quantity: 100, kind: "RECEIVE" });

    const app = await buildApp([fixture, other], fixture.tenantId);
    const otherApp = await buildApp([fixture, other], other.tenantId);
    const emptyTenant = newTenant();
    const emptyApp = await buildApp([fixture, other], emptyTenant);
    const readOnly = await buildApp([fixture], fixture.tenantId, []);
    try {
      const items = (await abc(app)).json().items;
      expect(items).toEqual([
        expect.objectContaining({ itemId: fixture.items[0]!.id, quantity: 7, class: "A" }),
      ]);
      expect((await abc(otherApp)).json().items).toEqual([
        expect.objectContaining({ itemId: other.items[0]!.id, quantity: 100 }),
      ]);
      expect((await abc(emptyApp)).json().items).toEqual([]);
      expect((await abc(readOnly)).statusCode).toBe(403);
    } finally {
      await app.close();
      await otherApp.close();
      await emptyApp.close();
      await readOnly.close();
    }
  });

  it("validates the day window and warehouse id", async () => {
    const fixture = newFixture(["A item"]);
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      expect((await abc(app, "?days=0")).statusCode).toBe(400);
      expect((await abc(app, "?days=abc")).statusCode).toBe(400);
      expect((await abc(app, "?days=366")).statusCode).toBe(400);
      expect((await abc(app, "?warehouseId=nope")).statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
