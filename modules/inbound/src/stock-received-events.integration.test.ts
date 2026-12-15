import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import type {
  AppConfig,
  Db,
  DomainEventInput,
  EventBus,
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

interface Fixture {
  tenantId: string;
  warehouseId: string;
  otherWarehouseId: string;
  items: ItemFixture[];
}

function newFixture(itemNamesList: string[]): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    otherWarehouseId: randomUUID(),
    items: itemNamesList.map((name) => ({ id: randomUUID(), sku: name, name })),
  };
}

interface CapturedEvent {
  db: Db;
  event: DomainEventInput;
}

function itemNamesFor(fixtures: Fixture[], tenantId: string, ids: string[]): Map<string, string> {
  const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
  const wanted = new Set(ids);
  const names = new Map<string, string>();
  for (const item of fixture?.items ?? []) {
    if (wanted.has(item.id)) names.set(item.id, item.name);
  }
  return names;
}

function createContext(fixtures: Fixture[], captured: CapturedEvent[]): ModuleContext {
  const events: EventBus = {
    publish: async (db, event) => {
      captured.push({ db, event });
    },
  };
  const stock = new StockService(
    pool,
    async (tenantId, ids) => itemNamesFor(fixtures, tenantId, ids),
    events,
  );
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
    getCustomer: async () => null,
    itemNames: async (tenantId: string, ids: string[]) => itemNamesFor(fixtures, tenantId, ids),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events,
    clock: { now: () => new Date("2026-12-16T04:00:00.000Z") },
    config,
    ports: { stock, mdm, audit } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(fixtures: Fixture[], tenantId: string, captured: CapturedEvent[]) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const caller = principal(tenantId, ["warehouse:read", "warehouse:write"]);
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
  registerInboundRoutes(app, createContext(fixtures, captured));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

interface TestResponse {
  statusCode: number;
  json(): any;
  body: string;
}

async function inject(
  app: App,
  method: "GET" | "POST" | "PATCH",
  url: string,
  payload?: Record<string, unknown>,
): Promise<TestResponse> {
  const response = await app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
  });
  return response as unknown as TestResponse;
}

async function insertStock(input: {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  batch?: string;
  expiryDate?: string;
  quantity: number;
}): Promise<void> {
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, expiry_date, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      randomUUID(),
      input.tenantId,
      input.warehouseId,
      input.itemId,
      input.batch ?? "",
      input.expiryDate ?? null,
      input.quantity,
    ],
  );
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("stock.received events", () => {
  it("publishes on direct stock receive with optional batch and expiry", async () => {
    const fixture = newFixture(["Widget", "Gadget"]);
    const [widget, gadget] = fixture.items;
    const captured: CapturedEvent[] = [];
    const app = await buildApp([fixture], fixture.tenantId, captured);
    try {
      const withLot = await inject(app, "POST", "/api/v1/stock/receive", {
        warehouseId: fixture.warehouseId,
        itemId: widget!.id,
        quantity: 5,
        batch: "B1",
        expiryDate: "2027-01-31",
      });
      expect(withLot.statusCode).toBe(201);
      expect(captured).toHaveLength(1);
      expect(captured[0]!.db).toBeDefined();
      expect(captured[0]!.event).toEqual({
        name: "stock.received",
        tenantId: fixture.tenantId,
        payload: {
          warehouseId: fixture.warehouseId,
          itemId: widget!.id,
          quantity: 5,
          batch: "B1",
          expiryDate: "2027-01-31",
        },
      });

      const withoutLot = await inject(app, "POST", "/api/v1/stock/receive", {
        warehouseId: fixture.warehouseId,
        itemId: gadget!.id,
        quantity: 3,
      });
      expect(withoutLot.statusCode).toBe(201);
      expect(captured).toHaveLength(2);
      expect(captured[1]!.event).toEqual({
        name: "stock.received",
        tenantId: fixture.tenantId,
        payload: {
          warehouseId: fixture.warehouseId,
          itemId: gadget!.id,
          quantity: 3,
        },
      });
      expect("batch" in (captured[1]!.event.payload as Record<string, unknown>)).toBe(false);
      expect("expiryDate" in (captured[1]!.event.payload as Record<string, unknown>)).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("publishes per received ASN line", async () => {
    const fixture = newFixture(["Widget", "Gadget"]);
    const [widget, gadget] = fixture.items;
    const captured: CapturedEvent[] = [];
    const app = await buildApp([fixture], fixture.tenantId, captured);
    try {
      const created = await inject(app, "POST", "/api/v1/inbound/asns", {
        asnNo: "ASN-EVT",
        warehouseId: fixture.warehouseId,
        supplierName: "Supplier",
        expectedAt: "2026-12-16T09:00:00.000Z",
        lines: [
          {
            itemId: widget!.id,
            quantity: 4,
            batch: "AB1",
            expiryDate: "2027-02-28",
          },
          { itemId: gadget!.id, quantity: 2 },
        ],
      });
      expect(created.statusCode).toBe(201);
      const asn = created.json();
      expect(captured).toHaveLength(0);

      const received = await inject(app, "POST", `/api/v1/inbound/asns/${asn.id}/receive`, {
        lines: [
          { lineId: asn.lines[0].id, quantity: 4 },
          { lineId: asn.lines[1].id, quantity: 2 },
        ],
      });
      expect(received.statusCode).toBe(200);
      expect(captured).toHaveLength(2);
      expect(captured.map((entry) => entry.event)).toEqual([
        {
          name: "stock.received",
          tenantId: fixture.tenantId,
          payload: {
            warehouseId: fixture.warehouseId,
            itemId: widget!.id,
            quantity: 4,
            batch: "AB1",
            expiryDate: "2027-02-28",
          },
        },
        {
          name: "stock.received",
          tenantId: fixture.tenantId,
          payload: {
            warehouseId: fixture.warehouseId,
            itemId: gadget!.id,
            quantity: 2,
          },
        },
      ]);
    } finally {
      await app.close();
    }
  });

  it("publishes only for GOOD return dispositions", async () => {
    const fixture = newFixture(["Widget", "Gadget"]);
    const [widget, gadget] = fixture.items;
    const captured: CapturedEvent[] = [];
    const app = await buildApp([fixture], fixture.tenantId, captured);
    try {
      const created = await inject(app, "POST", "/api/v1/inbound/returns", {
        returnNo: "RET-EVT",
        warehouseId: fixture.warehouseId,
        lines: [
          {
            itemId: widget!.id,
            quantity: 3,
            batch: "RB1",
            expiryDate: "2027-03-31",
          },
          { itemId: gadget!.id, quantity: 2 },
        ],
      });
      expect(created.statusCode).toBe(201);
      const receipt = created.json();
      expect(captured).toHaveLength(0);

      const disposed = await inject(app, "POST", `/api/v1/inbound/returns/${receipt.id}/dispose`, {
        lines: [
          { lineId: receipt.lines[0].id, disposition: "GOOD" },
          { lineId: receipt.lines[1].id, disposition: "SCRAP" },
        ],
      });
      expect(disposed.statusCode).toBe(200);
      expect(captured).toHaveLength(1);
      expect(captured[0]!.event).toEqual({
        name: "stock.received",
        tenantId: fixture.tenantId,
        payload: {
          warehouseId: fixture.warehouseId,
          itemId: widget!.id,
          quantity: 3,
          batch: "RB1",
          expiryDate: "2027-03-31",
        },
      });
    } finally {
      await app.close();
    }
  });

  it("publishes on transfer receive, not on dispatch", async () => {
    const fixture = newFixture(["Widget"]);
    const item = fixture.items[0]!;
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: item.id,
      batch: "TB1",
      expiryDate: "2027-04-30",
      quantity: 10,
    });
    const captured: CapturedEvent[] = [];
    const app = await buildApp([fixture], fixture.tenantId, captured);
    try {
      const created = await inject(app, "POST", "/api/v1/inbound/transfers", {
        reference: "TRF-EVT",
        fromWarehouseId: fixture.warehouseId,
        toWarehouseId: fixture.otherWarehouseId,
        lines: [
          {
            itemId: item.id,
            quantity: 4,
            batch: "TB1",
            expiryDate: "2027-04-30",
          },
        ],
      });
      expect(created.statusCode).toBe(201);
      const transfer = created.json();

      const dispatched = await inject(
        app,
        "POST",
        `/api/v1/inbound/transfers/${transfer.id}/dispatch`,
      );
      expect(dispatched.statusCode).toBe(200);
      expect(captured).toHaveLength(0);

      const received = await inject(
        app,
        "POST",
        `/api/v1/inbound/transfers/${transfer.id}/receive`,
      );
      expect(received.statusCode).toBe(200);
      expect(captured).toHaveLength(1);
      expect(captured[0]!.event).toEqual({
        name: "stock.received",
        tenantId: fixture.tenantId,
        payload: {
          warehouseId: fixture.otherWarehouseId,
          itemId: item.id,
          quantity: 4,
          batch: "TB1",
          expiryDate: "2027-04-30",
        },
      });
    } finally {
      await app.close();
    }
  });

  it("publishes on kit assemble and disassemble output", async () => {
    const fixture = newFixture(["Kit", "Component"]);
    const [kitItem, component] = fixture.items;
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: component!.id,
      quantity: 10,
    });
    const captured: CapturedEvent[] = [];
    const app = await buildApp([fixture], fixture.tenantId, captured);
    try {
      const created = await inject(app, "POST", "/api/v1/inbound/kits", {
        kitItemId: kitItem!.id,
        components: [{ itemId: component!.id, quantity: 2 }],
      });
      expect(created.statusCode).toBe(201);
      const kit = created.json();

      const assembled = await inject(app, "POST", `/api/v1/inbound/kits/${kit.id}/assemble`, {
        warehouseId: fixture.warehouseId,
        quantity: 1,
      });
      expect(assembled.statusCode).toBe(200);
      expect(captured).toHaveLength(1);
      expect(captured[0]!.event).toEqual({
        name: "stock.received",
        tenantId: fixture.tenantId,
        payload: { warehouseId: fixture.warehouseId, itemId: kitItem!.id, quantity: 1 },
      });

      const disassembled = await inject(
        app,
        "POST",
        `/api/v1/inbound/kits/${kit.id}/disassemble`,
        { warehouseId: fixture.warehouseId, quantity: 1 },
      );
      expect(disassembled.statusCode).toBe(200);
      expect(captured).toHaveLength(2);
      expect(captured[1]!.event).toEqual({
        name: "stock.received",
        tenantId: fixture.tenantId,
        payload: { warehouseId: fixture.warehouseId, itemId: component!.id, quantity: 2 },
      });
    } finally {
      await app.close();
    }
  });

  it("does not fail when no event bus is supplied", async () => {
    const fixture = newFixture(["Widget"]);
    const item = fixture.items[0]!;
    const stock = new StockService(pool, async (tenantId, ids) =>
      itemNamesFor([fixture], tenantId, ids),
    );
    const received = await stock.receiveStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      itemId: item.id,
      quantity: 2,
    });
    expect(received).toMatchObject({
      warehouseId: fixture.warehouseId,
      itemId: item.id,
      qtyOnHand: 2,
    });
  });
});
