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

interface AuditCall {
  tenantId: string;
  action: string;
  entity: string;
  entityId?: string;
  data?: unknown;
}

interface Fixture {
  tenantId: string;
  warehouseId: string;
  itemId: string;
}

function newFixture(): Fixture {
  return { tenantId: newTenant(), warehouseId: randomUUID(), itemId: randomUUID() };
}

function createContext(audits?: AuditCall[]): ModuleContext {
  const mdm = {
    getWarehouse: async () => null,
    itemNames: async () => new Map(),
  } as unknown as Ports["mdm"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-16T04:00:00.000Z") },
    config,
    ports: {
      mdm,
      audit: {
        record: async (input: AuditCall) => {
          audits?.push(input);
        },
      },
    } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  _fixtures: Fixture[],
  tenantId: string,
  options: { permissions?: Permission[]; authenticated?: boolean; audits?: AuditCall[] } = {},
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const authenticated = options.authenticated ?? true;
  const caller = principal(tenantId, options.permissions ?? ["warehouse:read", "warehouse:write"]);
  app.addHook("onRequest", async (request) => {
    request.principal = authenticated ? caller : null;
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
  registerInboundRoutes(app, createContext(options.audits));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function insertStock(
  fixture: Fixture,
  overrides: { warehouseId?: string; itemId?: string; batch?: string } = {},
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      fixture.tenantId,
      overrides.warehouseId ?? fixture.warehouseId,
      overrides.itemId ?? fixture.itemId,
      overrides.batch ?? "",
      10,
    ],
  );
  return id;
}

function receive(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/serials", payload });
}

function listSerials(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/serials${query}` });
}

function getSerial(app: App, serialNo: string) {
  return app.inject({
    method: "GET",
    url: `/api/v1/inbound/serials/${encodeURIComponent(serialNo)}`,
  });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("serial numbers", () => {
  it("creates, lists and fetches serials with audit", async () => {
    const fixture = newFixture();
    const stockId = await insertStock(fixture);
    const otherStockId = await insertStock(fixture, {
      warehouseId: randomUUID(),
      itemId: randomUUID(),
      batch: "B2",
    });
    const audits: AuditCall[] = [];
    const app = await buildApp([fixture], fixture.tenantId, { audits });
    try {
      const created = await receive(app, {
        stockId,
        serials: ["  SN-002  ", "SN-001"],
      });
      expect(created.statusCode).toBe(201);
      const items = created.json().items;
      expect(items.map((item: { serialNo: string }) => item.serialNo)).toEqual(["SN-002", "SN-001"]);
      expect(items[0]).toMatchObject({
        stockId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        serialNo: "SN-002",
        status: "IN_STOCK",
      });
      expect(Object.keys(items[0]).sort()).toEqual(
        ["createdAt", "id", "itemId", "serialNo", "status", "stockId", "updatedAt", "warehouseId"].sort(),
      );

      expect(audits).toEqual([
        expect.objectContaining({
          tenantId: fixture.tenantId,
          action: "serial.receive",
          entityId: stockId,
          data: { stockId, count: 2 },
        }),
      ]);

      const all = await listSerials(app);
      expect(all.statusCode).toBe(200);
      expect(all.json().items.map((item: { serialNo: string }) => item.serialNo)).toEqual([
        "SN-001",
        "SN-002",
      ]);

      const exact = await listSerials(app, "?serialNo=%20SN-002%20");
      expect(exact.json().items).toHaveLength(1);
      expect(exact.json().items[0].serialNo).toBe("SN-002");

      expect(
        (await listSerials(app, `?stockId=${otherStockId}`)).json().items,
      ).toEqual([]);
      expect(
        (await listSerials(app, `?stockId=${stockId}`)).json().items,
      ).toHaveLength(2);
      expect(
        (await listSerials(app, `?itemId=${fixture.itemId}`)).json().items,
      ).toHaveLength(2);
      expect(
        (await listSerials(app, `?itemId=${randomUUID()}`)).json().items,
      ).toEqual([]);
      expect(
        (await listSerials(app, `?warehouseId=${fixture.warehouseId}`)).json().items,
      ).toHaveLength(2);
      expect(
        (await listSerials(app, `?warehouseId=${randomUUID()}`)).json().items,
      ).toEqual([]);

      const detail = await getSerial(app, " SN-001 ");
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toMatchObject({ serialNo: "SN-001", stockId, status: "IN_STOCK" });

      expect((await getSerial(app, "SN-404")).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("rejects unknown or foreign stock, duplicate serials and rolls back batches", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const fixtures = [fixture, other];
    const stockId = await insertStock(fixture);
    const foreignStockId = await insertStock(other);
    const app = await buildApp(fixtures, fixture.tenantId);
    const otherApp = await buildApp(fixtures, other.tenantId);
    try {
      expect((await receive(app, { stockId: randomUUID(), serials: ["A"] })).statusCode).toBe(404);
      expect((await receive(app, { stockId: foreignStockId, serials: ["A"] })).statusCode).toBe(404);

      const duplicateRequest = await receive(app, {
        stockId,
        serials: ["SN-1", "SN-2", "SN-1"],
      });
      expect(duplicateRequest.statusCode).toBe(409);
      expect(duplicateRequest.json().error.code).toBe("CONFLICT");
      expect(duplicateRequest.json().error.details).toEqual({ serials: ["SN-1"] });
      expect((await listSerials(app)).json().items).toEqual([]);

      expect((await receive(app, { stockId, serials: ["SN-1"] })).statusCode).toBe(201);
      expect((await receive(app, { stockId, serials: ["SN-1"] })).statusCode).toBe(409);
      expect(
        (await receive(app, { stockId, serials: ["SN-2"] })).statusCode,
      ).toBe(201);

      const partialConflict = await receive(app, {
        stockId,
        serials: ["SN-3", "SN-1", "SN-4"],
      });
      expect(partialConflict.statusCode).toBe(409);
      expect(partialConflict.json().error.details).toEqual({ serials: ["SN-1"] });
      const afterConflict = await listSerials(app);
      expect(afterConflict.json().items.map((item: { serialNo: string }) => item.serialNo)).toEqual([
        "SN-1",
        "SN-2",
      ]);

      expect(
        (await receive(app, { stockId, serials: ["SN-3", "SN-4"] })).statusCode,
      ).toBe(201);
      expect((await listSerials(app)).json().items).toHaveLength(4);

      // Same serial in another tenant is independent.
      expect(
        (await receive(otherApp, { stockId: foreignStockId, serials: ["SN-1"] })).statusCode,
      ).toBe(201);
      expect((await listSerials(otherApp)).json().items).toHaveLength(1);
      expect((await getSerial(otherApp, "SN-2")).statusCode).toBe(404);
      expect((await listSerials(otherApp, `?stockId=${stockId}`)).json().items).toEqual([]);
    } finally {
      await app.close();
      await otherApp.close();
    }
  });

  it("validates batch size, serial length and permissions and filters by status", async () => {
    const fixture = newFixture();
    const stockId = await insertStock(fixture);
    const app = await buildApp([fixture], fixture.tenantId);
    const noRead = await buildApp([fixture], fixture.tenantId, { permissions: ["warehouse:write"] });
    const readOnly = await buildApp([fixture], fixture.tenantId, { permissions: ["warehouse:read"] });
    const unauthenticated = await buildApp([fixture], fixture.tenantId, { authenticated: false });
    const noPermissions = await buildApp([fixture], fixture.tenantId, { permissions: [] });
    try {
      expect((await receive(app, { stockId, serials: [] })).statusCode).toBe(400);
      expect((await receive(app, { stockId, serials: ["   "] })).statusCode).toBe(400);
      expect(
        (await receive(app, { stockId, serials: ["x".repeat(121)] })).statusCode,
      ).toBe(400);
      expect(
        (
          await receive(app, {
            stockId,
            serials: Array.from({ length: 201 }, (_, index) => `BULK-${index}`),
          })
        ).statusCode,
      ).toBe(400);
      expect((await receive(app, { stockId: "nope", serials: ["A"] })).statusCode).toBe(400);
      expect((await listSerials(app, "?status=LOST")).statusCode).toBe(400);
      expect((await listSerials(app, `?stockId=nope`)).statusCode).toBe(400);

      const batch = Array.from({ length: 200 }, (_, index) => `BULK-${String(index).padStart(3, "0")}`);
      const created = await receive(app, { stockId, serials: batch });
      expect(created.statusCode).toBe(201);
      expect(created.json().items).toHaveLength(200);
      expect(
        (await receive(app, { stockId, serials: ["ZZZ-EXTRA"] })).statusCode,
      ).toBe(201);

      const listed = await listSerials(app);
      expect(listed.statusCode).toBe(200);
      expect(listed.json().items).toHaveLength(200);

      await pool.query(
        `update inbound.serial_number set status = 'VOID' where tenant_id = $1 and serial_no = $2`,
        [fixture.tenantId, "BULK-000"],
      );
      const voided = await listSerials(app, "?status=VOID");
      expect(voided.json().items.map((item: { serialNo: string }) => item.serialNo)).toEqual([
        "BULK-000",
      ]);
      const inStock = await listSerials(app, "?status=IN_STOCK");
      expect(inStock.json().items).toHaveLength(200);
      expect(
        inStock.json().items.some((item: { serialNo: string }) => item.serialNo === "BULK-000"),
      ).toBe(false);

      expect((await receive(readOnly, { stockId, serials: ["NO-WRITE"] })).statusCode).toBe(403);
      expect((await listSerials(noRead)).statusCode).toBe(403);
      expect((await getSerial(noRead, "BULK-001")).statusCode).toBe(403);
      expect((await receive(unauthenticated, { stockId, serials: ["NO-AUTH"] })).statusCode).toBe(401);
      expect((await listSerials(unauthenticated)).statusCode).toBe(401);
      expect((await getSerial(unauthenticated, "BULK-001")).statusCode).toBe(401);
      expect((await listSerials(noPermissions)).statusCode).toBe(403);
    } finally {
      await app.close();
      await noRead.close();
      await readOnly.close();
      await unauthenticated.close();
      await noPermissions.close();
    }
  });
});
