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
  fromWarehouseId: string;
  toWarehouseId: string;
  items: ItemFixture[];
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    fromWarehouseId: randomUUID(),
    toWarehouseId: randomUUID(),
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
          (entry.fromWarehouseId === warehouseId || entry.toWarehouseId === warehouseId),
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
  batch?: string;
  quantity: number;
  expiryDate?: string;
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

function transferPayload(fixture: Fixture, overrides: Record<string, unknown> = {}) {
  return {
    reference: "TRF-2026-0001",
    fromWarehouseId: fixture.fromWarehouseId,
    toWarehouseId: fixture.toWarehouseId,
    lines: [
      {
        itemId: fixture.items[0]!.id,
        quantity: 4,
        batch: "B1",
        expiryDate: "2027-01-31",
      },
      { itemId: fixture.items[1]!.id, quantity: 2, expiryDate: "2027-06-30" },
    ],
    ...overrides,
  };
}

function createTransfer(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/transfers", payload });
}

function listTransfers(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/transfers${query}` });
}

function transferAction(app: App, id: string, action: "dispatch" | "receive" | "cancel") {
  return app.inject({
    method: action === "cancel" ? "PATCH" : "POST",
    url: `/api/v1/inbound/transfers/${id}/${action}`,
  });
}

async function stockAt(
  app: App,
  warehouseId: string,
): Promise<Map<string, { itemId: string; batch: string; qtyOnHand: number; expiryDate: string | null }>> {
  const response = await app.inject({ method: "GET", url: `/api/v1/stock?warehouseId=${warehouseId}` });
  return new Map(
    response
      .json()
      .items.map(
        (item: {
          itemId: string;
          batch: string | null;
          qtyOnHand: number;
          expiryDate: string | null;
        }) => [`${item.itemId}:${item.batch ?? ""}`, item],
      ),
  );
}

async function transferMovements(tenantId: string) {
  const { rows } = await pool.query<{ kind: string; batch: string; quantity: number }>(
    `select kind, batch, quantity
       from inbound.batch_movement
      where tenant_id = $1 and kind in ('TRANSFER_OUT', 'TRANSFER_IN')
      order by kind asc, batch asc`,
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

describe.skipIf(!databaseReady)("transfers", () => {
  it("creates, lists and returns transfer details", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createTransfer(app, transferPayload(fixture));
      expect(created.statusCode).toBe(201);
      const transfer = created.json();
      expect(transfer).toMatchObject({
        reference: "TRF-2026-0001",
        fromWarehouseId: fixture.fromWarehouseId,
        toWarehouseId: fixture.toWarehouseId,
        status: "DRAFT",
        lineCount: 2,
        totalQuantity: 6,
        dispatchedAt: null,
        receivedAt: null,
        cancelledAt: null,
      });
      expect(transfer.lines[0]).toMatchObject({
        itemId: fixture.items[0]!.id,
        itemName: "Widget",
        quantity: 4,
        batch: "B1",
        expiryDate: "2027-01-31",
      });

      const duplicate = await createTransfer(app, transferPayload(fixture));
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe("CONFLICT");

      const sameWarehouse = await createTransfer(
        app,
        transferPayload(fixture, { toWarehouseId: fixture.fromWarehouseId }),
      );
      expect(sameWarehouse.statusCode).toBe(422);

      expect(
        (await createTransfer(app, transferPayload(fixture, { toWarehouseId: randomUUID() }))).statusCode,
      ).toBe(404);

      const list = await listTransfers(app, "?status=DRAFT");
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);
      expect((await listTransfers(app, `?warehouseId=${fixture.toWarehouseId}`)).json().items).toHaveLength(1);

      const detail = await app.inject({
        method: "GET",
        url: `/api/v1/inbound/transfers/${transfer.id}`,
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().lines).toHaveLength(2);
    } finally {
      await app.close();
    }
  });

  it("dispatches source stock and receives it at the destination", async () => {
    const fixture = newFixture();
    const [widget, gadget] = fixture.items;
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.fromWarehouseId,
      itemId: widget!.id,
      batch: "B1",
      quantity: 10,
      expiryDate: "2027-01-31",
    });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.fromWarehouseId,
      itemId: gadget!.id,
      quantity: 5,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createTransfer(app, transferPayload(fixture));
      const transfer = created.json();

      const dispatched = await transferAction(app, transfer.id, "dispatch");
      expect(dispatched.statusCode).toBe(200);
      expect(dispatched.json().status).toBe("IN_TRANSIT");
      expect(dispatched.json().dispatchedAt).not.toBeNull();

      let source = await stockAt(app, fixture.fromWarehouseId);
      expect(source.get(`${widget!.id}:B1`)?.qtyOnHand).toBe(6);
      expect(source.get(`${gadget!.id}:`)?.qtyOnHand).toBe(3);
      expect(await stockAt(app, fixture.toWarehouseId)).toEqual(new Map());

      expect(await transferMovements(fixture.tenantId)).toEqual([
        { kind: "TRANSFER_OUT", batch: "", quantity: -2 },
        { kind: "TRANSFER_OUT", batch: "B1", quantity: -4 },
      ]);

      const received = await transferAction(app, transfer.id, "receive");
      expect(received.statusCode).toBe(200);
      expect(received.json().status).toBe("RECEIVED");
      expect(received.json().receivedAt).not.toBeNull();

      source = await stockAt(app, fixture.fromWarehouseId);
      const destination = await stockAt(app, fixture.toWarehouseId);
      expect(source.get(`${widget!.id}:B1`)?.qtyOnHand).toBe(6);
      expect(destination.get(`${widget!.id}:B1`)).toMatchObject({
        qtyOnHand: 4,
        expiryDate: "2027-01-31",
      });
      expect(destination.get(`${gadget!.id}:`)).toMatchObject({
        qtyOnHand: 2,
        expiryDate: "2027-06-30",
      });

      expect(await transferMovements(fixture.tenantId)).toEqual([
        { kind: "TRANSFER_IN", batch: "", quantity: 2 },
        { kind: "TRANSFER_IN", batch: "B1", quantity: 4 },
        { kind: "TRANSFER_OUT", batch: "", quantity: -2 },
        { kind: "TRANSFER_OUT", batch: "B1", quantity: -4 },
      ]);

      expect((await transferAction(app, transfer.id, "dispatch")).statusCode).toBe(409);
      expect((await transferAction(app, transfer.id, "receive")).statusCode).toBe(409);
      expect((await transferAction(app, transfer.id, "cancel")).statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("rejects dispatch when the source batch is short", async () => {
    const fixture = newFixture();
    const widget = fixture.items[0]!;
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.fromWarehouseId,
      itemId: widget.id,
      batch: "B1",
      quantity: 3,
    });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.fromWarehouseId,
      itemId: widget.id,
      batch: "B2",
      quantity: 10,
    });
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createTransfer(
        app,
        transferPayload(fixture, {
          lines: [{ itemId: widget.id, quantity: 4, batch: "B1" }],
        }),
      );
      const transfer = created.json();

      const rejected = await transferAction(app, transfer.id, "dispatch");
      expect(rejected.statusCode).toBe(422);
      expect(rejected.json().error.code).toBe("UNPROCESSABLE");
      expect(rejected.json().error.details).toMatchObject({ itemId: widget.id, available: 3 });

      const source = await stockAt(app, fixture.fromWarehouseId);
      expect(source.get(`${widget.id}:B1`)?.qtyOnHand).toBe(3);
      expect(source.get(`${widget.id}:B2`)?.qtyOnHand).toBe(10);
      expect(await transferMovements(fixture.tenantId)).toEqual([]);
      expect(
        (await app.inject({ method: "GET", url: `/api/v1/inbound/transfers/${transfer.id}` }))
          .json()
          .status,
      ).toBe("DRAFT");
    } finally {
      await app.close();
    }
  });

  it("cancels only draft transfers and is idempotent", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createTransfer(app, transferPayload(fixture));
      const transfer = created.json();

      const cancelled = await transferAction(app, transfer.id, "cancel");
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().status).toBe("CANCELLED");
      expect(cancelled.json().cancelledAt).not.toBeNull();
      expect((await transferAction(app, transfer.id, "cancel")).json().status).toBe("CANCELLED");
      expect((await transferAction(app, transfer.id, "dispatch")).statusCode).toBe(409);
      expect((await transferAction(app, transfer.id, "receive")).statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("scopes transfers by tenant", async () => {
    const fixtureA = newFixture();
    const fixtureB = newFixture();
    const appA = await buildApp([fixtureA, fixtureB], fixtureA.tenantId);
    const appB = await buildApp([fixtureA, fixtureB], fixtureB.tenantId);
    try {
      const created = await createTransfer(appA, transferPayload(fixtureA));
      const transfer = created.json();

      expect((await listTransfers(appB)).json().items).toEqual([]);
      expect(
        (await appB.inject({ method: "GET", url: `/api/v1/inbound/transfers/${transfer.id}` })).statusCode,
      ).toBe(404);
      expect((await transferAction(appB, transfer.id, "dispatch")).statusCode).toBe(404);
      expect((await transferAction(appB, transfer.id, "receive")).statusCode).toBe(404);
      expect((await transferAction(appB, transfer.id, "cancel")).statusCode).toBe(404);
      expect(
        (await createTransfer(appB, transferPayload(fixtureA))).statusCode,
      ).toBe(404);
      expect((await listTransfers(appA)).json().items).toHaveLength(1);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("validates payloads and requires warehouse permissions", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    const readOnly = await buildApp([fixture], fixture.tenantId, ["warehouse:read"]);
    const noRead = await buildApp([fixture], fixture.tenantId, []);
    try {
      expect((await createTransfer(app, transferPayload(fixture, { lines: [] }))).statusCode).toBe(400);
      expect(
        (await createTransfer(
          app,
          transferPayload(fixture, { lines: [{ itemId: fixture.items[0]!.id, quantity: 0 }] }),
        )).statusCode,
      ).toBe(400);
      expect((await listTransfers(app, "?status=SHIPPED")).statusCode).toBe(400);

      expect((await createTransfer(readOnly, transferPayload(fixture))).statusCode).toBe(403);
      const created = await createTransfer(app, transferPayload(fixture));
      expect((await transferAction(readOnly, created.json().id, "dispatch")).statusCode).toBe(403);
      expect((await transferAction(readOnly, created.json().id, "receive")).statusCode).toBe(403);
      expect((await transferAction(readOnly, created.json().id, "cancel")).statusCode).toBe(403);
      expect((await listTransfers(noRead)).statusCode).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
      await noRead.close();
    }
  });
});
