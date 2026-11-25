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

interface Fixture {
  tenantId: string;
  warehouseId: string;
  otherWarehouseId: string;
}

function newFixture(): Fixture {
  return {
    tenantId: newTenant(),
    warehouseId: randomUUID(),
    otherWarehouseId: randomUUID(),
  };
}

function createContext(): ModuleContext {
  const mdm = {
    itemNames: async () => new Map(),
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
  registerInboundRoutes(app, createContext());
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function insertMovement(input: {
  tenantId: string;
  warehouseId: string;
  quantity: number;
  occurredAt: string;
  kind?: string;
}): Promise<void> {
  await pool.query(
    `insert into inbound.batch_movement
       (id, tenant_id, batch, item_id, warehouse_id, quantity, kind, occurred_at)
     values ($1, $2, '', $3, $4, $5, $6, $7)`,
    [
      randomUUID(),
      input.tenantId,
      randomUUID(),
      input.warehouseId,
      input.quantity,
      input.kind ?? (input.quantity >= 0 ? "RECEIVE" : "TRANSFER_OUT"),
      input.occurredAt,
    ],
  );
}

async function insertStock(input: {
  tenantId: string;
  warehouseId: string;
  quantity: number;
  daysAgo: number;
}): Promise<void> {
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, qty_on_hand, created_at)
     values ($1, $2, $3, $4, $5, $6, now() - make_interval(days => $7))`,
    [
      randomUUID(),
      input.tenantId,
      input.warehouseId,
      randomUUID(),
      randomUUID(),
      input.quantity,
      input.daysAgo,
    ],
  );
}

function flow(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/warehouse-flow${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("warehouse flow report", () => {
  it("groups signed movements by day and warehouse and computes weighted dwell", async () => {
    const fixture = newFixture();
    const other = newFixture();
    await insertMovement({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      quantity: 10,
      occurredAt: "2026-12-01T12:00:00Z",
    });
    await insertMovement({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      quantity: -3,
      occurredAt: "2026-12-01T13:00:00Z",
      kind: "ADJUSTMENT",
    });
    await insertMovement({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      quantity: 2,
      occurredAt: "2026-12-01T14:00:00Z",
    });
    await insertMovement({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      quantity: 5,
      occurredAt: "2026-12-01T12:00:00Z",
    });
    await insertMovement({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      quantity: -2,
      occurredAt: "2026-12-02T12:00:00Z",
      kind: "ALLOCATION_COMMIT",
    });
    await insertMovement({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      quantity: 100,
      occurredAt: "2026-12-03T12:00:00Z",
    });
    await insertMovement({
      tenantId: other.tenantId,
      warehouseId: other.warehouseId,
      quantity: 50,
      occurredAt: "2026-12-01T12:00:00Z",
    });

    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      quantity: 10,
      daysAgo: 10,
    });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.warehouseId,
      quantity: 30,
      daysAgo: 2,
    });
    await insertStock({
      tenantId: fixture.tenantId,
      warehouseId: fixture.otherWarehouseId,
      quantity: 5,
      daysAgo: 4,
    });
    await insertStock({
      tenantId: other.tenantId,
      warehouseId: other.warehouseId,
      quantity: 100,
      daysAgo: 30,
    });

    const app = await buildApp(fixture.tenantId);
    const otherApp = await buildApp(other.tenantId);
    try {
      const response = await flow(app, "?from=2026-12-01&to=2026-12-02");
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.from).toBe("2026-12-01");
      expect(body.to).toBe("2026-12-02");
      const expectedRows = [
        {
          date: "2026-12-01",
          warehouseId: fixture.warehouseId,
          inboundQuantity: 12,
          outboundQuantity: 3,
          netQuantity: 9,
        },
        {
          date: "2026-12-01",
          warehouseId: fixture.otherWarehouseId,
          inboundQuantity: 5,
          outboundQuantity: 0,
          netQuantity: 5,
        },
        {
          date: "2026-12-02",
          warehouseId: fixture.warehouseId,
          inboundQuantity: 0,
          outboundQuantity: 2,
          netQuantity: -2,
        },
      ].sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.warehouseId.localeCompare(b.warehouseId),
      );
      expect(body.rows).toEqual(expectedRows);
      const expectedDwell = [
        { warehouseId: fixture.warehouseId, units: 40, averageDays: 4 },
        { warehouseId: fixture.otherWarehouseId, units: 5, averageDays: 4 },
      ].sort((a, b) => a.warehouseId.localeCompare(b.warehouseId));
      expect(body.dwell).toEqual(expectedDwell);

      const filtered = await flow(
        app,
        `?from=2026-12-01&to=2026-12-02&warehouseId=${fixture.warehouseId}`,
      );
      expect(filtered.json().rows).toHaveLength(2);
      expect(filtered.json().rows.every((row: { warehouseId: string }) => row.warehouseId === fixture.warehouseId)).toBe(true);
      expect(filtered.json().dwell).toEqual([
        { warehouseId: fixture.warehouseId, units: 40, averageDays: 4 },
      ]);

      const otherBody = (await flow(otherApp, "?from=2026-12-01&to=2026-12-02")).json();
      expect(otherBody.rows).toEqual([
        {
          date: "2026-12-01",
          warehouseId: other.warehouseId,
          inboundQuantity: 50,
          outboundQuantity: 0,
          netQuantity: 50,
        },
      ]);
      expect(otherBody.dwell).toEqual([
        { warehouseId: other.warehouseId, units: 100, averageDays: 30 },
      ]);
    } finally {
      await app.close();
      await otherApp.close();
    }
  });

  it("returns empty rows for an empty window and validates the query", async () => {
    const fixture = newFixture();
    const app = await buildApp(fixture.tenantId);
    const readOnly = await buildApp(fixture.tenantId, []);
    try {
      const empty = await flow(app, "?from=2026-12-10&to=2026-12-10");
      expect(empty.statusCode).toBe(200);
      expect(empty.json().rows).toEqual([]);
      expect(empty.json().dwell).toEqual([]);

      expect((await flow(app)).statusCode).toBe(400);
      expect((await flow(app, "?from=2026-12-10")).statusCode).toBe(400);
      expect((await flow(app, "?from=2026-12-10&to=2026-12-09")).statusCode).toBe(400);
      expect((await flow(app, "?from=nope&to=2026-12-10")).statusCode).toBe(400);
      expect((await flow(app, "?from=2026-12-10&to=2026-12-10&warehouseId=nope")).statusCode).toBe(400);
      expect((await flow(readOnly, "?from=2026-12-10&to=2026-12-10")).statusCode).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
    }
  });
});
