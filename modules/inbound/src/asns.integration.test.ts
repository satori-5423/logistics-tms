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
  sku: string;
  name: string;
}

interface TenantFixture {
  tenantId: string;
  warehouseId: string;
  items: ItemFixture[];
}

function newFixture(skus: string[]): TenantFixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    items: skus.map((sku) => ({ id: randomUUID(), sku, name: `Item ${sku}` })),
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
    getWarehouse: async (tenantId: string, warehouseId: string) => {
      const fixture = fixtures.find(
        (entry) => entry.tenantId === tenantId && entry.warehouseId === warehouseId,
      );
      return fixture
        ? {
            id: warehouseId,
            code: "WH-TEST",
            name: "Test warehouse",
            city: null,
            address: null,
            active: true,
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
            sku: item.sku,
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

function createAsn(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/asns", payload });
}

function receiveAsn(app: App, id: string, lines: Array<{ lineId: string; quantity: number }>) {
  return app.inject({ method: "POST", url: `/api/v1/inbound/asns/${id}/receive`, payload: { lines } });
}

function cancelAsn(app: App, id: string) {
  return app.inject({ method: "PATCH", url: `/api/v1/inbound/asns/${id}/cancel` });
}

function asnPayload(
  fixture: TenantFixture,
  asnNo: string,
  lines: Array<{ itemId: string; quantity: number; batch?: string; expiryDate?: string }>,
) {
  return {
    asnNo,
    warehouseId: fixture.warehouseId,
    supplierName: "Aurora Supplier",
    expectedAt: "2026-12-15T09:00:00.000Z",
    lines,
  };
}

async function stockRows(tenantId: string) {
  const { rows } = await pool.query<{ item_id: string; batch: string; qty_on_hand: number }>(
    `select item_id, batch, qty_on_hand from inbound.stock where tenant_id = $1 order by item_id, batch`,
    [tenantId],
  );
  return rows.map((row) => ({ ...row, qty_on_hand: Number(row.qty_on_hand) }));
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("ASN routes", () => {
  it("creates an ASN, lists it and returns it with lines", async () => {
    const fixture = newFixture(["SKU-1", "SKU-2"]);
    const [first, second] = fixture.items;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createAsn(
        app,
        asnPayload(fixture, " ASN-2026-0001 ", [
          { itemId: first!.id, quantity: 10, batch: "B1", expiryDate: "2027-01-31" },
          { itemId: second!.id, quantity: 5 },
        ]),
      );
      expect(created.statusCode).toBe(201);
      const asn = created.json();
      expect(asn).toMatchObject({
        asnNo: "ASN-2026-0001",
        warehouseId: fixture.warehouseId,
        supplierName: "Aurora Supplier",
        status: "EXPECTED",
        lineCount: 2,
        totalQuantity: 15,
        receivedQuantity: 0,
      });
      expect(asn.lines).toHaveLength(2);
      expect(asn.lines[0]).toMatchObject({
        lineNo: 1,
        itemId: first!.id,
        itemName: "Item SKU-1",
        quantity: 10,
        receivedQuantity: 0,
        remainingQuantity: 10,
        batch: "B1",
        expiryDate: "2027-01-31",
      });

      const list = await app.inject({
        method: "GET",
        url: `/api/v1/inbound/asns?warehouseId=${fixture.warehouseId}`,
      });
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);
      expect(list.json().items[0]).toMatchObject({
        id: asn.id,
        asnNo: "ASN-2026-0001",
        lineCount: 2,
        totalQuantity: 15,
      });

      const detail = await app.inject({ method: "GET", url: `/api/v1/inbound/asns/${asn.id}` });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().lines).toHaveLength(2);
      expect(detail.json().lines[1]).toMatchObject({ itemId: second!.id, remainingQuantity: 5 });
    } finally {
      await app.close();
    }
  });

  it("rejects an unknown warehouse, an unknown item and a duplicate ASN number", async () => {
    const fixture = newFixture(["SKU-1"]);
    const item = fixture.items[0]!;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const unknownWarehouse = await createAsn(app, {
        ...asnPayload(fixture, "ASN-WH", [{ itemId: item.id, quantity: 1 }]),
        warehouseId: randomUUID(),
      });
      expect(unknownWarehouse.statusCode).toBe(404);
      expect(unknownWarehouse.json().error.code).toBe("NOT_FOUND");

      const unknownItem = await createAsn(
        app,
        asnPayload(fixture, "ASN-ITEM", [{ itemId: randomUUID(), quantity: 1 }]),
      );
      expect(unknownItem.statusCode).toBe(404);

      const first = await createAsn(
        app,
        asnPayload(fixture, "ASN-DUP", [{ itemId: item.id, quantity: 1 }]),
      );
      expect(first.statusCode).toBe(201);
      const duplicate = await createAsn(
        app,
        asnPayload(fixture, "ASN-DUP", [{ itemId: item.id, quantity: 1 }]),
      );
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe("CONFLICT");

      const list = await app.inject({
        method: "GET",
        url: `/api/v1/inbound/asns?warehouseId=${fixture.warehouseId}`,
      });
      expect(list.json().items).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("receives lines partially and then completely through the stock port", async () => {
    const fixture = newFixture(["SKU-1"]);
    const item = fixture.items[0]!;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createAsn(
        app,
        asnPayload(fixture, "ASN-RECV", [
          { itemId: item.id, quantity: 10, batch: "B1", expiryDate: "2027-01-31" },
        ]),
      );
      const asn = created.json();
      const lineId = asn.lines[0].id;

      const partial = await receiveAsn(app, asn.id, [{ lineId, quantity: 4 }]);
      expect(partial.statusCode).toBe(200);
      expect(partial.json()).toMatchObject({ status: "PARTIAL", receivedQuantity: 4 });
      expect(partial.json().lines[0]).toMatchObject({ receivedQuantity: 4, remainingQuantity: 6 });
      expect(partial.json().lines[0].expiryDate).toBe("2027-01-31");
      await expect(stockRows(fixture.tenantId)).resolves.toEqual([
        { item_id: item.id, batch: "B1", qty_on_hand: 4 },
      ]);

      const complete = await receiveAsn(app, asn.id, [{ lineId, quantity: 6 }]);
      expect(complete.statusCode).toBe(200);
      expect(complete.json()).toMatchObject({ status: "RECEIVED", receivedQuantity: 10 });
      expect(complete.json().lines[0]).toMatchObject({ receivedQuantity: 10, remainingQuantity: 0 });
      await expect(stockRows(fixture.tenantId)).resolves.toEqual([
        { item_id: item.id, batch: "B1", qty_on_hand: 10 },
      ]);

      const again = await receiveAsn(app, asn.id, [{ lineId, quantity: 1 }]);
      expect(again.statusCode).toBe(409);
      expect(again.json().error.code).toBe("CONFLICT");
    } finally {
      await app.close();
    }
  });

  it("rejects over-receiving, unknown lines and invalid quantities", async () => {
    const fixture = newFixture(["SKU-1"]);
    const item = fixture.items[0]!;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createAsn(
        app,
        asnPayload(fixture, "ASN-LIMIT", [{ itemId: item.id, quantity: 5 }]),
      );
      const asn = created.json();
      const lineId = asn.lines[0].id;

      const over = await receiveAsn(app, asn.id, [{ lineId, quantity: 6 }]);
      expect(over.statusCode).toBe(422);
      expect(over.json().error.code).toBe("UNPROCESSABLE");
      await expect(stockRows(fixture.tenantId)).resolves.toEqual([]);

      const unknownLine = await receiveAsn(app, asn.id, [{ lineId: randomUUID(), quantity: 1 }]);
      expect(unknownLine.statusCode).toBe(404);

      const zero = await receiveAsn(app, asn.id, [{ lineId, quantity: 0 }]);
      expect(zero.statusCode).toBe(400);

      const empty = await receiveAsn(app, asn.id, []);
      expect(empty.statusCode).toBe(400);

      const detail = await app.inject({ method: "GET", url: `/api/v1/inbound/asns/${asn.id}` });
      expect(detail.json().lines[0].receivedQuantity).toBe(0);
      expect(detail.json().status).toBe("EXPECTED");
    } finally {
      await app.close();
    }
  });

  it("cancels expected ASNs, is idempotent and refuses received ASNs", async () => {
    const fixture = newFixture(["SKU-1"]);
    const item = fixture.items[0]!;
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createAsn(
        app,
        asnPayload(fixture, "ASN-CANCEL", [{ itemId: item.id, quantity: 3 }]),
      );
      const asn = created.json();

      const cancelled = await cancelAsn(app, asn.id);
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().status).toBe("CANCELLED");

      const again = await cancelAsn(app, asn.id);
      expect(again.statusCode).toBe(200);
      expect(again.json().status).toBe("CANCELLED");

      const receiveCancelled = await receiveAsn(app, asn.id, [{ lineId: asn.lines[0].id, quantity: 1 }]);
      expect(receiveCancelled.statusCode).toBe(409);

      const completed = await createAsn(
        app,
        asnPayload(fixture, "ASN-DONE", [{ itemId: item.id, quantity: 2 }]),
      );
      const completedAsn = completed.json();
      expect(
        (await receiveAsn(app, completedAsn.id, [{ lineId: completedAsn.lines[0].id, quantity: 2 }]))
          .statusCode,
      ).toBe(200);
      const cancelCompleted = await cancelAsn(app, completedAsn.id);
      expect(cancelCompleted.statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("scopes ASNs by tenant", async () => {
    const fixtureA = newFixture(["SKU-A"]);
    const fixtureB = newFixture(["SKU-B"]);
    const appA = await buildApp([fixtureA, fixtureB], fixtureA.tenantId);
    const appB = await buildApp([fixtureA, fixtureB], fixtureB.tenantId);
    try {
      const created = await createAsn(
        appA,
        asnPayload(fixtureA, "ASN-TENANT", [{ itemId: fixtureA.items[0]!.id, quantity: 4 }]),
      );
      expect(created.statusCode).toBe(201);
      const asn = created.json();

      const detailB = await appB.inject({ method: "GET", url: `/api/v1/inbound/asns/${asn.id}` });
      expect(detailB.statusCode).toBe(404);

      const receiveB = await receiveAsn(appB, asn.id, [{ lineId: asn.lines[0].id, quantity: 1 }]);
      expect(receiveB.statusCode).toBe(404);

      const cancelB = await cancelAsn(appB, asn.id);
      expect(cancelB.statusCode).toBe(404);

      const listB = await appB.inject({
        method: "GET",
        url: `/api/v1/inbound/asns?warehouseId=${fixtureA.warehouseId}`,
      });
      expect(listB.json().items).toEqual([]);

      const listA = await appA.inject({
        method: "GET",
        url: `/api/v1/inbound/asns?warehouseId=${fixtureA.warehouseId}`,
      });
      expect(listA.json().items).toHaveLength(1);
      expect(listA.json().items[0].status).toBe("EXPECTED");
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("validates payloads and requires warehouse:write to create", async () => {
    const fixture = newFixture(["SKU-1"]);
    const item = fixture.items[0]!;
    const app = await buildApp([fixture], fixture.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    try {
      const emptyLines = await createAsn(
        app,
        asnPayload(fixture, "ASN-EMPTY", []),
      );
      expect(emptyLines.statusCode).toBe(400);

      const zeroQuantity = await createAsn(
        app,
        asnPayload(fixture, "ASN-ZERO", [{ itemId: item.id, quantity: 0 }]),
      );
      expect(zeroQuantity.statusCode).toBe(400);

      const forbidden = await createAsn(
        readOnly,
        asnPayload(fixture, "ASN-403", [{ itemId: item.id, quantity: 1 }]),
      );
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json().error.code).toBe("FORBIDDEN");

      const badStatus = await app.inject({
        method: "GET",
        url: "/api/v1/inbound/asns?status=LOST",
      });
      expect(badStatus.statusCode).toBe(400);
    } finally {
      await app.close();
      await readOnly.close();
    }
  });
});
