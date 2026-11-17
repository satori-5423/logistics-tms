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
  otherWarehouseId: string;
  items: ItemFixture[];
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    otherWarehouseId: randomUUID(),
    items: [
      { id: randomUUID(), name: "Widget" },
      { id: randomUUID(), name: "Gadget" },
    ],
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
  const stock = new StockService(pool, async (tenantId, ids) => itemNames(fixtures, tenantId, ids));
  const mdm = {
    getWarehouse: async (tenantId: string, warehouseId: string) =>
      fixtures.find(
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
      const item = fixture?.items.find((entry) => entry.id === itemId);
      return item
        ? {
            id: item.id,
            sku: item.name,
            name: item.name,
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
  qtyOnHand: number;
  qtyAllocated?: number;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand, qty_allocated)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      input.tenantId,
      input.warehouseId,
      input.itemId,
      input.batch ?? "",
      input.qtyOnHand,
      input.qtyAllocated ?? 0,
    ],
  );
  return id;
}

async function insertHold(tenantId: string, stockId: string, quantity: number): Promise<void> {
  await pool.query(
    `insert into inbound.stock_hold (id, tenant_id, stock_id, quantity, reason)
     values ($1, $2, $3, $4, 'test hold')`,
    [randomUUID(), tenantId, stockId, quantity],
  );
}

function createCount(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/cycle-counts", payload });
}

function countLine(
  app: App,
  id: string,
  lineId: string,
  countedQuantity: number,
) {
  return app.inject({
    method: "PATCH",
    url: `/api/v1/inbound/cycle-counts/${id}/lines/${lineId}`,
    payload: { countedQuantity },
  });
}

function action(app: App, id: string, name: "submit" | "approve" | "cancel") {
  return app.inject({ method: "POST", url: `/api/v1/inbound/cycle-counts/${id}/${name}` });
}

function listCounts(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/cycle-counts${query}` });
}

async function qtyOnHand(tenantId: string, stockId: string): Promise<number> {
  const { rows } = await pool.query<{ qty: number }>(
    `select qty_on_hand as qty from inbound.stock where tenant_id = $1 and id = $2`,
    [tenantId, stockId],
  );
  return Number(rows[0]?.qty ?? 0);
}

async function cycleMovements(tenantId: string) {
  const { rows } = await pool.query<{ quantity: number; batch: string; kind: string }>(
    `select quantity, batch, kind
       from inbound.batch_movement
      where tenant_id = $1 and kind = 'CYCLE_COUNT'
      order by occurred_at asc`,
    [tenantId],
  );
  return rows.map((row) => ({ ...row, quantity: Number(row.quantity) }));
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("cycle counts", () => {
  it("creates a DRAFT snapshot and lists it", async () => {
    const fixture = newFixture();
    const [widget, gadget] = fixture.items;
    await insertStock({ ...fixture, itemId: widget!.id, batch: "B1", qtyOnHand: 10 });
    await insertStock({ ...fixture, itemId: widget!.id, batch: "B2", qtyOnHand: 4 });
    await insertStock({ ...fixture, itemId: gadget!.id, batch: "", qtyOnHand: 5 });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      itemId: widget!.id,
      batch: "OTHER",
      qtyOnHand: 99,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createCount(app, {
        warehouseId: fixture.warehouseId,
        itemIds: [widget!.id],
      });
      expect(created.statusCode).toBe(201);
      const count = created.json();
      expect(count).toMatchObject({
        warehouseId: fixture.warehouseId,
        status: "DRAFT",
        lineCount: 2,
        countedLines: 0,
      });
      expect(count.lines).toHaveLength(2);
      expect(count.lines[0]).toMatchObject({
        itemId: widget!.id,
        itemName: "Widget",
        batch: "B1",
        expectedQty: 10,
        countedQty: null,
        difference: null,
      });
      expect(count.lines[1]).toMatchObject({ batch: "B2", expectedQty: 4 });

      const all = await createCount(app, { warehouseId: fixture.warehouseId });
      expect(all.statusCode).toBe(201);
      expect(all.json().lineCount).toBe(3);

      const list = await listCounts(app, `?warehouseId=${fixture.warehouseId}&status=DRAFT`);
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(2);

      const detail = await app.inject({
        method: "GET",
        url: `/api/v1/inbound/cycle-counts/${count.id}`,
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().lines).toHaveLength(2);

      const empty = await createCount(app, {
        warehouseId: fixture.warehouseId,
        itemIds: [randomUUID()],
      });
      expect(empty.statusCode).toBe(422);
      expect(empty.json().error.code).toBe("UNPROCESSABLE");
    } finally {
      await app.close();
    }
  });

  it("counts, submits, approves differences and prevents repeats", async () => {
    const fixture = newFixture();
    const [widget, gadget] = fixture.items;
    const widgetStock = await insertStock({ ...fixture, itemId: widget!.id, batch: "B1", qtyOnHand: 10 });
    const gadgetStock = await insertStock({ ...fixture, itemId: gadget!.id, batch: "", qtyOnHand: 5 });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createCount(app, { warehouseId: fixture.warehouseId });
      const count = created.json();
      const widgetLine = count.lines.find(
        (line: { itemId: string }) => line.itemId === widget!.id,
      );
      const gadgetLine = count.lines.find(
        (line: { itemId: string }) => line.itemId === gadget!.id,
      );

      const counted = await countLine(app, count.id, widgetLine.id, 7);
      expect(counted.statusCode).toBe(200);
      expect(counted.json().status).toBe("COUNTING");
      expect(
        counted.json().lines.find((line: { id: string }) => line.id === widgetLine.id),
      ).toMatchObject({ countedQty: 7, difference: -3 });

      const incomplete = await action(app, count.id, "submit");
      expect(incomplete.statusCode).toBe(422);
      expect(incomplete.json().error.code).toBe("UNPROCESSABLE");

      expect((await countLine(app, count.id, gadgetLine.id, 5)).statusCode).toBe(200);
      const submitted = await action(app, count.id, "submit");
      expect(submitted.statusCode).toBe(200);
      expect(submitted.json().status).toBe("REVIEW");

      const approved = await action(app, count.id, "approve");
      expect(approved.statusCode).toBe(200);
      expect(approved.json().status).toBe("COMPLETED");
      expect(approved.json().completedAt).not.toBeNull();

      await expect(qtyOnHand(fixture.tenantId, widgetStock)).resolves.toBe(7);
      await expect(qtyOnHand(fixture.tenantId, gadgetStock)).resolves.toBe(5);
      await expect(cycleMovements(fixture.tenantId)).resolves.toEqual([
        { quantity: -3, batch: "B1", kind: "CYCLE_COUNT" },
      ]);

      expect((await action(app, count.id, "approve")).statusCode).toBe(409);
      expect((await action(app, count.id, "cancel")).statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("sets counted as the absolute target when stock changed after the snapshot", async () => {
    const fixture = newFixture();
    const widget = fixture.items[0]!;
    const stockId = await insertStock({ ...fixture, itemId: widget.id, batch: "B1", qtyOnHand: 10 });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createCount(app, { warehouseId: fixture.warehouseId });
      const count = created.json();
      await countLine(app, count.id, count.lines[0].id, 7);
      await action(app, count.id, "submit");

      // Stock arrives after the snapshot: the old delta would have produced 11.
      expect(
        (await app.inject({
          method: "POST",
          url: "/api/v1/stock/receive",
          payload: { warehouseId: fixture.warehouseId, itemId: widget.id, quantity: 4, batch: "B1" },
        })).statusCode,
      ).toBe(201);
      await expect(qtyOnHand(fixture.tenantId, stockId)).resolves.toBe(14);

      const approved = await action(app, count.id, "approve");
      expect(approved.statusCode).toBe(200);
      await expect(qtyOnHand(fixture.tenantId, stockId)).resolves.toBe(7);
      await expect(cycleMovements(fixture.tenantId)).resolves.toEqual([
        { quantity: -7, batch: "B1", kind: "CYCLE_COUNT" },
      ]);
    } finally {
      await app.close();
    }
  });

  it("blocks differences that would make available quantity negative", async () => {
    const fixture = newFixture();
    const widget = fixture.items[0]!;
    const stockId = await insertStock({
      ...fixture,
      itemId: widget.id,
      batch: "B1",
      qtyOnHand: 5,
      qtyAllocated: 3,
    });
    await insertHold(fixture.tenantId, stockId, 1);
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const blocked = await createCount(app, { warehouseId: fixture.warehouseId });
      const blockedCount = blocked.json();
      await countLine(app, blockedCount.id, blockedCount.lines[0].id, 1);
      await action(app, blockedCount.id, "submit");

      const rejected = await action(app, blockedCount.id, "approve");
      expect(rejected.statusCode).toBe(422);
      expect(rejected.json().error.code).toBe("UNPROCESSABLE");
      expect(rejected.json().error.details).toMatchObject({
        available: 1,
        counted: 1,
        required: 4,
      });
      await expect(qtyOnHand(fixture.tenantId, stockId)).resolves.toBe(5);
      expect(
        (await app.inject({ method: "GET", url: `/api/v1/inbound/cycle-counts/${blockedCount.id}` }))
          .json()
          .status,
      ).toBe("REVIEW");

      const boundary = await createCount(app, { warehouseId: fixture.warehouseId });
      const boundaryCount = boundary.json();
      await countLine(app, boundaryCount.id, boundaryCount.lines[0].id, 4);
      await action(app, boundaryCount.id, "submit");
      expect((await action(app, boundaryCount.id, "approve")).statusCode).toBe(200);
      await expect(qtyOnHand(fixture.tenantId, stockId)).resolves.toBe(4);
      await expect(cycleMovements(fixture.tenantId)).resolves.toEqual([
        { quantity: -1, batch: "B1", kind: "CYCLE_COUNT" },
      ]);
    } finally {
      await app.close();
    }
  });

  it("cancels counts and refuses further edits", async () => {
    const fixture = newFixture();
    const widget = fixture.items[0]!;
    await insertStock({ ...fixture, itemId: widget.id, batch: "B1", qtyOnHand: 10 });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createCount(app, { warehouseId: fixture.warehouseId });
      const count = created.json();
      expect((await countLine(app, count.id, count.lines[0].id, 8)).statusCode).toBe(200);

      const cancelled = await action(app, count.id, "cancel");
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().status).toBe("CANCELLED");
      expect((await action(app, count.id, "cancel")).json().status).toBe("CANCELLED");

      expect((await countLine(app, count.id, count.lines[0].id, 9)).statusCode).toBe(409);
      expect((await action(app, count.id, "submit")).statusCode).toBe(409);
      expect((await action(app, count.id, "approve")).statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("scopes cycle counts by tenant", async () => {
    const fixtureA = newFixture();
    const fixtureB = newFixture();
    const widget = fixtureA.items[0]!;
    await insertStock({ ...fixtureA, itemId: widget.id, batch: "B1", qtyOnHand: 10 });
    const appA = await buildApp([fixtureA, fixtureB], fixtureA.tenantId);
    const appB = await buildApp([fixtureA, fixtureB], fixtureB.tenantId);
    try {
      const created = await createCount(appA, { warehouseId: fixtureA.warehouseId });
      const count = created.json();

      expect((await listCounts(appB, `?warehouseId=${fixtureA.warehouseId}`)).json().items).toEqual([]);
      expect(
        (await appB.inject({ method: "GET", url: `/api/v1/inbound/cycle-counts/${count.id}` })).statusCode,
      ).toBe(404);
      expect((await countLine(appB, count.id, count.lines[0].id, 1)).statusCode).toBe(404);
      expect((await action(appB, count.id, "submit")).statusCode).toBe(404);
      expect((await action(appB, count.id, "approve")).statusCode).toBe(404);
      expect((await action(appB, count.id, "cancel")).statusCode).toBe(404);

      expect((await listCounts(appA, "?status=DRAFT")).json().items).toHaveLength(1);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("validates payloads and requires warehouse:write", async () => {
    const fixture = newFixture();
    const widget = fixture.items[0]!;
    await insertStock({ ...fixture, itemId: widget.id, batch: "B1", qtyOnHand: 10 });
    const app = await buildApp([fixture], fixture.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      const created = await createCount(app, { warehouseId: fixture.warehouseId });
      const count = created.json();

      expect((await countLine(app, count.id, count.lines[0].id, -1)).statusCode).toBe(400);
      expect((await countLine(app, count.id, randomUUID(), 1)).statusCode).toBe(404);
      expect(
        (await createCount(app, { warehouseId: randomUUID() })).statusCode,
      ).toBe(404);
      expect((await listCounts(app, "?status=OPEN")).statusCode).toBe(400);

      expect(
        (await createCount(readOnly, { warehouseId: fixture.warehouseId })).statusCode,
      ).toBe(403);
      expect((await countLine(readOnly, count.id, count.lines[0].id, 1)).statusCode).toBe(403);
      expect((await action(readOnly, count.id, "submit")).statusCode).toBe(403);
      expect((await action(readOnly, count.id, "approve")).statusCode).toBe(403);
      expect((await action(readOnly, count.id, "cancel")).statusCode).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
    }
  });
});
