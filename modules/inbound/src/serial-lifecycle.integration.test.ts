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

function createContext(audits: AuditCall[]): ModuleContext {
  const mdm = {
    itemNames: async () => new Map<string, string>(),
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
          audits.push(input);
        },
      },
    } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  tenantId: string,
  options: {
    permissions?: Permission[];
    authenticated?: boolean;
    audits?: AuditCall[];
  } = {},
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const authenticated = options.authenticated ?? true;
  const caller = principal(
    tenantId,
    options.permissions ?? ["warehouse:read", "warehouse:write"],
  );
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
  registerInboundRoutes(app, createContext(options.audits ?? []));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function insertStock(
  fixture: Fixture,
  options: { batch?: string; quantity?: number } = {},
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      fixture.tenantId,
      fixture.warehouseId,
      fixture.itemId,
      options.batch ?? "",
      options.quantity ?? 10,
    ],
  );
  return id;
}

function receive(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/serials", payload });
}

function outbound(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/serials/outbound", payload });
}

function returnSerials(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/serials/return", payload });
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

function history(app: App, serialNo: string) {
  return app.inject({
    method: "GET",
    url: `/api/v1/inbound/serials/${encodeURIComponent(serialNo)}/history`,
  });
}

function serialNos(items: Array<{ serialNo: string }>): string[] {
  return items.map((item) => item.serialNo);
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("serial lifecycle", () => {
  it("records IN_STOCK history when serials are received", async () => {
    const fixture = newFixture();
    const stockId = await insertStock(fixture);
    const audits: AuditCall[] = [];
    const app = await buildApp(fixture.tenantId, { audits });
    try {
      const created = await receive(app, {
        stockId,
        serials: ["  SN-1  ", "SN-2"],
      });
      expect(created.statusCode).toBe(201);
      expect(serialNos(created.json().items)).toEqual(["SN-1", "SN-2"]);
      expect(audits).toEqual([
        expect.objectContaining({
          action: "serial.receive",
          entityId: stockId,
          data: { stockId, count: 2 },
        }),
      ]);

      const response = await history(app, "  SN-1  ");
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.serial).toMatchObject({
        stockId,
        warehouseId: fixture.warehouseId,
        itemId: fixture.itemId,
        serialNo: "SN-1",
        status: "IN_STOCK",
      });
      expect(body.events).toHaveLength(1);
      expect(body.events[0]).toMatchObject({
        status: "IN_STOCK",
        reference: null,
      });
      expect(typeof body.events[0].id).toBe("string");
      expect(typeof body.events[0].occurredAt).toBe("string");

      expect((await history(app, "SN-NOPE")).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("moves serials outbound in request order with history and audit", async () => {
    const fixture = newFixture();
    const stockId = await insertStock(fixture);
    const audits: AuditCall[] = [];
    const app = await buildApp(fixture.tenantId, { audits });
    try {
      expect(
        (await receive(app, { stockId, serials: ["SN-1", "SN-2", "SN-3"] })).statusCode,
      ).toBe(201);
      audits.length = 0;

      const response = await outbound(app, {
        stockId,
        serials: ["SN-2", "SN-1"],
        reference: "  SO-1  ",
      });
      expect(response.statusCode).toBe(200);
      expect(serialNos(response.json().items)).toEqual(["SN-2", "SN-1"]);
      expect(response.json().items.every((item: { status: string }) => item.status === "OUTBOUND")).toBe(
        true,
      );
      expect(audits).toEqual([
        expect.objectContaining({
          tenantId: fixture.tenantId,
          action: "serial.outbound",
          entity: "serial_number",
          entityId: stockId,
          data: { stockId, count: 2, reference: "SO-1" },
        }),
      ]);

      expect((await getSerial(app, "SN-1")).json().status).toBe("OUTBOUND");
      expect(
        (await listSerials(app, "?status=OUTBOUND")).json().items.map(
          (item: { serialNo: string }) => item.serialNo,
        ),
      ).toEqual(["SN-1", "SN-2"]);
      expect(
        (await listSerials(app, "?status=IN_STOCK")).json().items.map(
          (item: { serialNo: string }) => item.serialNo,
        ),
      ).toEqual(["SN-3"]);

      const firstHistory = (await history(app, "SN-1")).json();
      expect(firstHistory.serial.status).toBe("OUTBOUND");
      expect(firstHistory.events.map((event: { status: string }) => event.status)).toEqual([
        "IN_STOCK",
        "OUTBOUND",
      ]);
      expect(firstHistory.events.map((event: { reference: string | null }) => event.reference)).toEqual([
        null,
        "SO-1",
      ]);
      expect(firstHistory.events[0].occurredAt <= firstHistory.events[1].occurredAt).toBe(true);

      const withoutReference = await outbound(app, { stockId, serials: ["SN-3"] });
      expect(withoutReference.statusCode).toBe(200);
      expect(serialNos(withoutReference.json().items)).toEqual(["SN-3"]);
      expect(audits[1]).toMatchObject({
        action: "serial.outbound",
        data: { stockId, count: 1 },
      });
      expect("reference" in (audits[1]!.data as Record<string, unknown>)).toBe(false);
      const secondHistory = (await history(app, "SN-3")).json();
      expect(secondHistory.events.map((event: { reference: string | null }) => event.reference)).toEqual([
        null,
        null,
      ]);
    } finally {
      await app.close();
    }
  });

  it("rejects invalid or conflicting outbound batches atomically", async () => {
    const fixtureA = newFixture();
    const fixtureB = newFixture();
    const stockA = await insertStock(fixtureA);
    const stockA2 = await insertStock(fixtureA, { batch: "STOCK-2" });
    const stockB = await insertStock(fixtureB);
    const auditsA: AuditCall[] = [];
    const appA = await buildApp(fixtureA.tenantId, { audits: auditsA });
    const appB = await buildApp(fixtureB.tenantId);
    try {
      expect(
        (await receive(appA, { stockId: stockA, serials: ["SN-1", "SN-2", "SN-3"] })).statusCode,
      ).toBe(201);
      expect(
        (await receive(appA, { stockId: stockA2, serials: ["SN-STOCK2"] })).statusCode,
      ).toBe(201);
      expect(
        (await receive(appB, { stockId: stockB, serials: ["SN-FOREIGN"] })).statusCode,
      ).toBe(201);
      expect(
        (await outbound(appA, { stockId: stockA, serials: ["SN-2"], reference: "SETUP" })).statusCode,
      ).toBe(200);
      auditsA.length = 0;

      expect(
        (await outbound(appA, { stockId: stockA, serials: ["SN-1", "SN-1"] })).statusCode,
      ).toBe(400);
      expect(
        (await outbound(appA, { stockId: stockA, serials: ["SN-1"], extra: true })).statusCode,
      ).toBe(400);
      expect((await outbound(appA, { stockId: stockA, serials: [] })).statusCode).toBe(400);
      expect(
        (await outbound(appA, { stockId: stockA, serials: ["SN-1"], reference: "x".repeat(121) }))
          .statusCode,
      ).toBe(400);
      expect((await outbound(appA, { stockId: "nope", serials: ["SN-1"] })).statusCode).toBe(400);
      expect((await outbound(appA, { stockId: stockA, serials: ["   "] })).statusCode).toBe(400);

      const missing = await outbound(appA, {
        stockId: stockA,
        serials: ["SN-1", "SN-MISSING"],
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.details).toEqual({ serials: ["SN-MISSING"] });

      const wrongStock = await outbound(appA, { stockId: stockA, serials: ["SN-STOCK2"] });
      expect(wrongStock.statusCode).toBe(404);
      expect(wrongStock.json().error.details).toEqual({ serials: ["SN-STOCK2"] });

      const crossTenant = await outbound(appA, { stockId: stockA, serials: ["SN-FOREIGN"] });
      expect(crossTenant.statusCode).toBe(404);
      expect(crossTenant.json().error.details).toEqual({ serials: ["SN-FOREIGN"] });

      const conflict = await outbound(appA, {
        stockId: stockA,
        serials: ["SN-1", "SN-2"],
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json().error.code).toBe("CONFLICT");
      expect(conflict.json().error.details).toEqual({ serials: ["SN-2"] });

      expect((await history(appA, "SN-1")).json().serial.status).toBe("IN_STOCK");
      expect((await history(appA, "SN-1")).json().events).toHaveLength(1);
      expect((await history(appA, "SN-2")).json().serial.status).toBe("OUTBOUND");
      expect((await history(appA, "SN-2")).json().events).toHaveLength(2);
      expect((await history(appA, "SN-STOCK2")).json().serial.status).toBe("IN_STOCK");
      expect((await history(appB, "SN-FOREIGN")).json().serial.status).toBe("IN_STOCK");
      expect(auditsA.filter((entry) => entry.action === "serial.outbound")).toHaveLength(0);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("returns outbound serials with history and audit without changing stock quantities", async () => {
    const fixture = newFixture();
    const stockId = await insertStock(fixture, { quantity: 5 });
    const audits: AuditCall[] = [];
    const app = await buildApp(fixture.tenantId, { audits });
    try {
      expect(
        (await receive(app, { stockId, serials: ["SN-1", "SN-2", "SN-3"] })).statusCode,
      ).toBe(201);
      expect(
        (await outbound(app, { stockId, serials: ["SN-1", "SN-2"], reference: "OUT-REF" }))
          .statusCode,
      ).toBe(200);
      audits.length = 0;

      const response = await returnSerials(app, {
        serials: ["SN-2", "SN-1"],
        reference: "  RET-1  ",
      });
      expect(response.statusCode).toBe(200);
      expect(serialNos(response.json().items)).toEqual(["SN-2", "SN-1"]);
      expect(response.json().items.every((item: { status: string }) => item.status === "RETURNED")).toBe(
        true,
      );
      expect(audits).toEqual([
        expect.objectContaining({
          tenantId: fixture.tenantId,
          action: "serial.return",
          entity: "serial_number",
          data: { count: 2, reference: "RET-1" },
        }),
      ]);

      expect(
        (await listSerials(app, "?status=RETURNED")).json().items.map(
          (item: { serialNo: string }) => item.serialNo,
        ),
      ).toEqual(["SN-1", "SN-2"]);
      expect((await listSerials(app, "?status=OUTBOUND")).json().items).toEqual([]);

      const trail = (await history(app, "SN-1")).json();
      expect(trail.serial.status).toBe("RETURNED");
      expect(trail.events.map((event: { status: string }) => event.status)).toEqual([
        "IN_STOCK",
        "OUTBOUND",
        "RETURNED",
      ]);
      expect(trail.events.map((event: { reference: string | null }) => event.reference)).toEqual([
        null,
        "OUT-REF",
        "RET-1",
      ]);
      expect(
        trail.events.every(
          (event: { occurredAt: string }, index: number) =>
            index === 0 || trail.events[index - 1].occurredAt <= event.occurredAt,
        ),
      ).toBe(true);

      const { rows } = await pool.query<{ qty_on_hand: number }>(
        `select qty_on_hand from inbound.stock where id = $1`,
        [stockId],
      );
      expect(rows[0]!.qty_on_hand).toBe(5);

      expect((await outbound(app, { stockId, serials: ["SN-3"] })).statusCode).toBe(200);
      audits.length = 0;
      const noReference = await returnSerials(app, { serials: ["SN-3"] });
      expect(noReference.statusCode).toBe(200);
      expect(audits[0]).toMatchObject({
        action: "serial.return",
        data: { count: 1 },
      });
      expect("reference" in (audits[0]!.data as Record<string, unknown>)).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("rejects invalid, unknown and non-outbound return batches atomically", async () => {
    const fixtureA = newFixture();
    const fixtureB = newFixture();
    const stockA = await insertStock(fixtureA);
    const stockB = await insertStock(fixtureB);
    const auditsA: AuditCall[] = [];
    const appA = await buildApp(fixtureA.tenantId, { audits: auditsA });
    const appB = await buildApp(fixtureB.tenantId);
    try {
      expect(
        (await receive(appA, { stockId: stockA, serials: ["SN-1", "SN-2", "SN-3"] })).statusCode,
      ).toBe(201);
      expect(
        (await receive(appB, { stockId: stockB, serials: ["SN-FOREIGN"] })).statusCode,
      ).toBe(201);
      expect(
        (await outbound(appA, { stockId: stockA, serials: ["SN-2", "SN-3"], reference: "OUT" }))
          .statusCode,
      ).toBe(200);
      auditsA.length = 0;

      expect((await returnSerials(appA, { serials: ["SN-2", "SN-2"] })).statusCode).toBe(400);
      expect(
        (await returnSerials(appA, { serials: ["SN-2"], stockId: stockA })).statusCode,
      ).toBe(400);
      expect((await returnSerials(appA, { serials: [] })).statusCode).toBe(400);
      expect((await returnSerials(appA, { serials: ["   "] })).statusCode).toBe(400);
      expect(
        (await returnSerials(appA, { serials: ["SN-2"], reference: "x".repeat(121) })).statusCode,
      ).toBe(400);

      const missing = await returnSerials(appA, { serials: ["SN-2", "SN-NONE"] });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.details).toEqual({ serials: ["SN-NONE"] });

      const crossTenant = await returnSerials(appA, { serials: ["SN-FOREIGN"] });
      expect(crossTenant.statusCode).toBe(404);
      expect(crossTenant.json().error.details).toEqual({ serials: ["SN-FOREIGN"] });

      const notOutbound = await returnSerials(appA, { serials: ["SN-2", "SN-1"] });
      expect(notOutbound.statusCode).toBe(409);
      expect(notOutbound.json().error.code).toBe("CONFLICT");
      expect(notOutbound.json().error.details).toEqual({ serials: ["SN-1"] });

      expect((await history(appA, "SN-2")).json().serial.status).toBe("OUTBOUND");
      expect((await history(appA, "SN-2")).json().events).toHaveLength(2);
      expect((await history(appA, "SN-1")).json().serial.status).toBe("IN_STOCK");
      expect((await history(appB, "SN-FOREIGN")).json().serial.status).toBe("IN_STOCK");
      expect(auditsA.filter((entry) => entry.action === "serial.return")).toHaveLength(0);

      const returned = await returnSerials(appA, { serials: ["SN-3"] });
      expect(returned.statusCode).toBe(200);
      expect(returned.json().items[0]).toMatchObject({ serialNo: "SN-3", status: "RETURNED" });
      expect(auditsA.filter((entry) => entry.action === "serial.return")).toHaveLength(1);
      expect((await history(appA, "SN-2")).json().serial.status).toBe("OUTBOUND");
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("enforces read/write permissions and authentication on lifecycle routes", async () => {
    const fixture = newFixture();
    const stockId = await insertStock(fixture);
    const app = await buildApp(fixture.tenantId);
    const readOnly = await buildApp(fixture.tenantId, { permissions: ["warehouse:read"] });
    const writeOnly = await buildApp(fixture.tenantId, { permissions: ["warehouse:write"] });
    const noPermissions = await buildApp(fixture.tenantId, { permissions: [] });
    const unauthenticated = await buildApp(fixture.tenantId, { authenticated: false });
    try {
      expect((await receive(app, { stockId, serials: ["SN-1"] })).statusCode).toBe(201);

      expect(
        (await outbound(unauthenticated, { stockId, serials: ["SN-1"] })).statusCode,
      ).toBe(401);
      expect((await returnSerials(unauthenticated, { serials: ["SN-1"] })).statusCode).toBe(401);
      expect((await history(unauthenticated, "SN-1")).statusCode).toBe(401);
      expect((await listSerials(unauthenticated)).statusCode).toBe(401);

      expect((await outbound(readOnly, { stockId, serials: ["SN-1"] })).statusCode).toBe(403);
      expect((await returnSerials(readOnly, { serials: ["SN-1"] })).statusCode).toBe(403);
      expect((await history(readOnly, "SN-1")).statusCode).toBe(200);
      expect((await listSerials(readOnly)).statusCode).toBe(200);

      expect((await history(writeOnly, "SN-1")).statusCode).toBe(403);
      expect((await listSerials(writeOnly)).statusCode).toBe(403);
      expect((await outbound(writeOnly, { stockId, serials: ["SN-1"] })).statusCode).toBe(200);
      expect((await returnSerials(writeOnly, { serials: ["SN-1"] })).statusCode).toBe(200);

      expect((await history(noPermissions, "SN-1")).statusCode).toBe(403);
      expect((await outbound(noPermissions, { stockId, serials: ["SN-1"] })).statusCode).toBe(403);
      expect((await returnSerials(noPermissions, { serials: ["SN-1"] })).statusCode).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
      await writeOnly.close();
      await noPermissions.close();
      await unauthenticated.close();
    }
  });
});
