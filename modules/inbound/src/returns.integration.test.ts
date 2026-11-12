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
  customerId: string;
  items: ItemFixture[];
}

function newFixture(itemNames: string[]): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    customerId: randomUUID(),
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
    getCustomer: async (tenantId: string, customerId: string) => {
      const fixture = fixtures.find(
        (entry) => entry.tenantId === tenantId && entry.customerId === customerId,
      );
      return fixture
        ? {
            id: fixture.customerId,
            code: "CUS-1",
            name: "Aurora Retail",
            contactName: null,
            contactPhone: null,
            email: null,
            city: "Shanghai",
            createdAt: "2026-12-09T00:00:00.000Z",
          }
        : null;
    },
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
            expiryTracked: true,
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

function createReturn(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/returns", payload });
}

function disposeReturn(app: App, id: string, lines: Array<{ lineId: string; disposition: string }>) {
  return app.inject({
    method: "POST",
    url: `/api/v1/inbound/returns/${id}/dispose`,
    payload: { lines },
  });
}

function listReturns(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/returns${query}` });
}

function stockByItem(app: App, warehouseId: string): Promise<Map<string, Record<string, unknown>>> {
  return app
    .inject({ method: "GET", url: `/api/v1/stock?warehouseId=${warehouseId}` })
    .then((response) =>
      new Map(
        response
          .json()
          .items.map((item: { itemId: string }) => [item.itemId, item as Record<string, unknown>]),
      ),
    );
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("return receipts", () => {
  it("creates, lists and returns a return receipt with lines", async () => {
    const fixture = newFixture(["Widget", "Gadget"]);
    const [widget, gadget] = fixture.items;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createReturn(app, {
        returnNo: "  RET-2026-0001  ",
        customerId: fixture.customerId,
        originalOrderNo: "ORD-2026-000001",
        warehouseId: fixture.warehouseId,
        lines: [
          { itemId: widget!.id, quantity: 3, batch: "B1", expiryDate: "2027-01-31" },
          { itemId: gadget!.id, quantity: 2 },
        ],
      });
      expect(created.statusCode).toBe(201);
      const receipt = created.json();
      expect(receipt).toMatchObject({
        returnNo: "RET-2026-0001",
        customerId: fixture.customerId,
        originalOrderNo: "ORD-2026-000001",
        warehouseId: fixture.warehouseId,
        status: "RECEIVED",
        lineCount: 2,
        totalQuantity: 5,
        disposedAt: null,
      });
      expect(receipt.lines).toHaveLength(2);
      expect(receipt.lines[0]).toMatchObject({
        lineNo: 1,
        itemId: widget!.id,
        itemName: "Widget",
        quantity: 3,
        batch: "B1",
        expiryDate: "2027-01-31",
        disposition: null,
      });

      const list = await listReturns(app, `?status=RECEIVED&warehouseId=${fixture.warehouseId}`);
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);
      expect(list.json().items[0]).toMatchObject({ id: receipt.id, lineCount: 2, totalQuantity: 5 });

      const detail = await app.inject({ method: "GET", url: `/api/v1/inbound/returns/${receipt.id}` });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().lines).toHaveLength(2);

      const duplicate = await createReturn(app, {
        returnNo: "RET-2026-0001",
        warehouseId: fixture.warehouseId,
        lines: [{ itemId: widget!.id, quantity: 1 }],
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe("CONFLICT");
    } finally {
      await app.close();
    }
  });

  it("rejects unknown warehouses, customers and items", async () => {
    const fixture = newFixture(["Widget"]);
    const item = fixture.items[0]!;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const unknownWarehouse = await createReturn(app, {
        returnNo: "RET-WH",
        warehouseId: randomUUID(),
        lines: [{ itemId: item.id, quantity: 1 }],
      });
      expect(unknownWarehouse.statusCode).toBe(404);

      const unknownCustomer = await createReturn(app, {
        returnNo: "RET-CUS",
        customerId: randomUUID(),
        warehouseId: fixture.warehouseId,
        lines: [{ itemId: item.id, quantity: 1 }],
      });
      expect(unknownCustomer.statusCode).toBe(404);

      const unknownItem = await createReturn(app, {
        returnNo: "RET-ITEM",
        warehouseId: fixture.warehouseId,
        lines: [{ itemId: randomUUID(), quantity: 1 }],
      });
      expect(unknownItem.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("disposes GOOD lines into stock and leaves SCRAP/REPAIR untouched", async () => {
    const fixture = newFixture(["Good", "Scrap", "Repair"]);
    const [good, scrap, repair] = fixture.items;
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: scrap!.id,
      quantity: 5,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createReturn(app, {
        returnNo: "RET-DISPOSE",
        warehouseId: fixture.warehouseId,
        lines: [
          { itemId: good!.id, quantity: 3, batch: "B1", expiryDate: "2027-01-31" },
          { itemId: scrap!.id, quantity: 2 },
          { itemId: repair!.id, quantity: 1 },
        ],
      });
      const receipt = created.json();
      const [goodLine, scrapLine, repairLine] = receipt.lines;

      const disposed = await disposeReturn(app, receipt.id, [
        { lineId: goodLine.id, disposition: "GOOD" },
        { lineId: scrapLine.id, disposition: "SCRAP" },
        { lineId: repairLine.id, disposition: "REPAIR" },
      ]);
      expect(disposed.statusCode).toBe(200);
      expect(disposed.json()).toMatchObject({ status: "DISPOSED" });
      expect(disposed.json().disposedAt).not.toBeNull();
      expect(disposed.json().lines.map((line: { disposition: string }) => line.disposition)).toEqual([
        "GOOD",
        "SCRAP",
        "REPAIR",
      ]);

      const stock = await stockByItem(app, fixture.warehouseId);
      expect(stock.get(good!.id)).toMatchObject({
        itemName: "Good",
        qtyOnHand: 3,
        batch: "B1",
        expiryDate: "2027-01-31",
      });
      expect(stock.get(scrap!.id)).toMatchObject({ qtyOnHand: 5, batch: null });
      expect(stock.has(repair!.id)).toBe(false);

      expect((await listReturns(app, "?status=DISPOSED")).json().items).toHaveLength(1);
      const again = await disposeReturn(app, receipt.id, [
        { lineId: goodLine.id, disposition: "GOOD" },
        { lineId: scrapLine.id, disposition: "SCRAP" },
        { lineId: repairLine.id, disposition: "REPAIR" },
      ]);
      expect(again.statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("rolls back GOOD restocks when the disposal transaction fails", async () => {
    const fixture = newFixture(["First", "Overflow"]);
    const [first, overflow] = fixture.items;
    // A receipt that overflows int4 on the second line aborts the transaction
    // after the first line's stock row was already inserted.
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: overflow!.id,
      quantity: 2_147_483_647,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createReturn(app, {
        returnNo: "RET-ROLLBACK",
        warehouseId: fixture.warehouseId,
        lines: [
          { itemId: first!.id, quantity: 3 },
          { itemId: overflow!.id, quantity: 1 },
        ],
      });
      expect(created.statusCode).toBe(201);
      const receipt = created.json();

      const disposed = await disposeReturn(app, receipt.id, [
        { lineId: receipt.lines[0].id, disposition: "GOOD" },
        { lineId: receipt.lines[1].id, disposition: "GOOD" },
      ]);
      expect(disposed.statusCode).toBe(500);

      const stock = await stockByItem(app, fixture.warehouseId);
      expect(stock.has(first!.id)).toBe(false);
      expect(stock.get(overflow!.id)).toMatchObject({ qtyOnHand: 2_147_483_647 });

      const detail = await app.inject({
        method: "GET",
        url: `/api/v1/inbound/returns/${receipt.id}`,
      });
      expect(detail.json().status).toBe("RECEIVED");
      expect(
        detail.json().lines.every((line: { disposition: string | null }) => line.disposition === null),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("requires a disposition for every line and rejects invalid lines", async () => {
    const fixture = newFixture(["Widget", "Gadget"]);
    const [widget, gadget] = fixture.items;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createReturn(app, {
        returnNo: "RET-VALIDATE",
        warehouseId: fixture.warehouseId,
        lines: [
          { itemId: widget!.id, quantity: 2 },
          { itemId: gadget!.id, quantity: 1 },
        ],
      });
      const receipt = created.json();
      const [first, second] = receipt.lines;

      const partial = await disposeReturn(app, receipt.id, [
        { lineId: first.id, disposition: "GOOD" },
      ]);
      expect(partial.statusCode).toBe(400);
      expect(partial.json().error.code).toBe("VALIDATION_FAILED");
      await expect(stockByItem(app, fixture.warehouseId)).resolves.toEqual(new Map());

      const duplicate = await disposeReturn(app, receipt.id, [
        { lineId: first.id, disposition: "GOOD" },
        { lineId: first.id, disposition: "SCRAP" },
        { lineId: second.id, disposition: "GOOD" },
      ]);
      expect(duplicate.statusCode).toBe(400);

      const unknownLine = await disposeReturn(app, receipt.id, [
        { lineId: randomUUID(), disposition: "GOOD" },
      ]);
      expect(unknownLine.statusCode).toBe(404);

      const invalidDisposition = await disposeReturn(app, receipt.id, [
        { lineId: first.id, disposition: "DONATE" },
      ]);
      expect(invalidDisposition.statusCode).toBe(400);

      const detail = await app.inject({ method: "GET", url: `/api/v1/inbound/returns/${receipt.id}` });
      expect(detail.json().status).toBe("RECEIVED");
      expect(detail.json().lines.every((line: { disposition: string | null }) => line.disposition === null)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("scopes returns by tenant", async () => {
    const fixtureA = newFixture(["Widget"]);
    const fixtureB = newFixture(["Gadget"]);
    const appA = await buildApp([fixtureA, fixtureB], fixtureA.tenantId);
    const appB = await buildApp([fixtureA, fixtureB], fixtureB.tenantId);
    try {
      const created = await createReturn(appA, {
        returnNo: "RET-TENANT",
        warehouseId: fixtureA.warehouseId,
        lines: [{ itemId: fixtureA.items[0]!.id, quantity: 2 }],
      });
      expect(created.statusCode).toBe(201);
      const receipt = created.json();

      expect((await appB.inject({ method: "GET", url: `/api/v1/inbound/returns/${receipt.id}` })).statusCode).toBe(404);
      expect(
        (await disposeReturn(appB, receipt.id, [{ lineId: receipt.lines[0].id, disposition: "SCRAP" }]))
          .statusCode,
      ).toBe(404);
      expect((await listReturns(appB, `?warehouseId=${fixtureA.warehouseId}`)).json().items).toEqual([]);
      expect((await listReturns(appA, "?status=RECEIVED")).json().items).toHaveLength(1);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("validates payloads and requires warehouse:write for mutations", async () => {
    const fixture = newFixture(["Widget"]);
    const item = fixture.items[0]!;
    const app = await buildApp([fixture], fixture.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      const emptyLines = await createReturn(app, {
        returnNo: "RET-EMPTY",
        warehouseId: fixture.warehouseId,
        lines: [],
      });
      expect(emptyLines.statusCode).toBe(400);

      const zeroQuantity = await createReturn(app, {
        returnNo: "RET-ZERO",
        warehouseId: fixture.warehouseId,
        lines: [{ itemId: item.id, quantity: 0 }],
      });
      expect(zeroQuantity.statusCode).toBe(400);

      expect((await listReturns(app, "?status=OPEN")).statusCode).toBe(400);

      const forbiddenCreate = await createReturn(readOnly, {
        returnNo: "RET-403",
        warehouseId: fixture.warehouseId,
        lines: [{ itemId: item.id, quantity: 1 }],
      });
      expect(forbiddenCreate.statusCode).toBe(403);
      expect(
        (await disposeReturn(readOnly, randomUUID(), [{ lineId: randomUUID(), disposition: "GOOD" }]))
          .statusCode,
      ).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
    }
  });
});
