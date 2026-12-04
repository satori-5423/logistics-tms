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
  return { tenantId: newTenant(), warehouseId: randomUUID(), otherWarehouseId: randomUUID() };
}

function createContext(fixtures: Fixture[]): ModuleContext {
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
    itemNames: async () => new Map(),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-15T04:00:00.000Z") },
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

function shiftPayload(warehouseId: string, overrides: Record<string, unknown> = {}) {
  return {
    warehouseId,
    workerName: "Alice",
    role: "RECEIVER",
    startedAt: "2026-12-15T09:00:00.000Z",
    endedAt: "2026-12-15T12:00:00.000Z",
    note: "morning",
    ...overrides,
  };
}

function createShift(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/labor-shifts", payload });
}

function listShifts(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/labor-shifts${query}` });
}

function patchShift(app: App, id: string, payload: Record<string, unknown>) {
  return app.inject({ method: "PATCH", url: `/api/v1/inbound/labor-shifts/${id}`, payload });
}

function deleteShift(app: App, id: string) {
  return app.inject({ method: "DELETE", url: `/api/v1/inbound/labor-shifts/${id}` });
}

function laborHours(app: App, query: string) {
  return app.inject({ method: "GET", url: `/api/v1/inbound/labor-hours${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("labor shifts", () => {
  it("creates, lists, updates and deletes shifts", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      const created = await createShift(app, shiftPayload(fixture.warehouseId));
      expect(created.statusCode).toBe(201);
      const shift = created.json();
      expect(shift).toMatchObject({
        warehouseId: fixture.warehouseId,
        workerName: "Alice",
        role: "RECEIVER",
        endedAt: "2026-12-15T12:00:00.000Z",
        note: "morning",
        createdBy: userId,
      });

      const list = await listShifts(app, `?warehouseId=${fixture.warehouseId}`);
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);

      const updated = await patchShift(app, shift.id, { role: "PACKER", note: null, endedAt: null });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ role: "PACKER", note: null, endedAt: null });

      const badEnd = await patchShift(app, shift.id, { endedAt: "2026-12-15T08:00:00.000Z" });
      expect(badEnd.statusCode).toBe(400);
      expect(badEnd.json().error.code).toBe("VALIDATION_FAILED");

      expect((await deleteShift(app, shift.id)).statusCode).toBe(200);
      expect((await deleteShift(app, shift.id)).statusCode).toBe(404);
      expect((await listShifts(app)).json().items).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("rejects overlapping shifts for the same worker", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      expect((await createShift(app, shiftPayload(fixture.warehouseId))).statusCode).toBe(201);

      const overlapping = await createShift(
        app,
        shiftPayload(fixture.warehouseId, {
          startedAt: "2026-12-15T09:30:00.000Z",
          endedAt: "2026-12-15T10:30:00.000Z",
        }),
      );
      expect(overlapping.statusCode).toBe(409);
      expect(overlapping.json().error.code).toBe("CONFLICT");

      expect(
        (await createShift(
          app,
          shiftPayload(fixture.warehouseId, {
            startedAt: "2026-12-15T12:00:00.000Z",
            endedAt: "2026-12-15T13:00:00.000Z",
          }),
        )).statusCode,
      ).toBe(201);
      expect(
        (await createShift(
          app,
          shiftPayload(fixture.warehouseId, {
            workerName: "Bob",
            startedAt: "2026-12-15T09:30:00.000Z",
            endedAt: "2026-12-15T10:30:00.000Z",
          }),
        )).statusCode,
      ).toBe(201);

      const open = await createShift(
        app,
        shiftPayload(fixture.warehouseId, {
          workerName: "Carol",
          startedAt: "2026-12-15T14:00:00.000Z",
          endedAt: undefined,
        }),
      );
      expect(open.statusCode).toBe(201);

      expect(
        (await createShift(
          app,
          shiftPayload(fixture.warehouseId, {
            workerName: "Carol",
            startedAt: "2026-12-15T15:00:00.000Z",
            endedAt: "2026-12-15T16:00:00.000Z",
          }),
        )).statusCode,
      ).toBe(409);

      expect(
        (await createShift(
          app,
          shiftPayload(fixture.warehouseId, {
            workerName: "Carol",
            startedAt: "2026-12-15T13:00:00.000Z",
            endedAt: "2026-12-15T14:00:00.000Z",
          }),
        )).statusCode,
      ).toBe(201);

      expect((await patchShift(app, open.json().id, { endedAt: "2026-12-15T16:00:00.000Z" })).statusCode).toBe(200);
      expect(
        (await createShift(
          app,
          shiftPayload(fixture.warehouseId, {
            workerName: "Carol",
            startedAt: "2026-12-15T16:00:00.000Z",
            endedAt: "2026-12-15T17:00:00.000Z",
          }),
        )).statusCode,
      ).toBe(201);

      const first = (await listShifts(app, "?warehouseId=" + fixture.warehouseId)).json().items.find(
        (item: { workerName: string; startedAt: string }) =>
          item.workerName === "Alice" && item.startedAt === "2026-12-15T09:00:00.000Z",
      );
      const extend = await patchShift(app, first.id, { endedAt: "2026-12-15T12:30:00.000Z" });
      expect(extend.statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });

  it("filters shifts by warehouse and intersecting time window", async () => {
    const fixture = newFixture();
    const app = await buildApp([fixture], fixture.tenantId);
    try {
      await createShift(
        app,
        shiftPayload(fixture.warehouseId, {
          workerName: "A",
          startedAt: "2026-12-15T09:00:00.000Z",
          endedAt: "2026-12-15T10:00:00.000Z",
        }),
      );
      await createShift(
        app,
        shiftPayload(fixture.warehouseId, {
          workerName: "B",
          startedAt: "2026-12-15T11:00:00.000Z",
          endedAt: "2026-12-15T12:00:00.000Z",
        }),
      );
      await createShift(
        app,
        shiftPayload(fixture.otherWarehouseId, {
          workerName: "C",
          startedAt: "2026-12-15T09:00:00.000Z",
          endedAt: "2026-12-15T10:00:00.000Z",
        }),
      );
      await createShift(
        app,
        shiftPayload(fixture.warehouseId, {
          workerName: "D",
          startedAt: "2026-12-15T13:00:00.000Z",
          endedAt: undefined,
        }),
      );

      const filtered = await listShifts(
        app,
        `?warehouseId=${fixture.warehouseId}` +
          "&from=2026-12-15T09:30:00.000Z&to=2026-12-15T11:30:00.000Z",
      );
      expect(filtered.statusCode).toBe(200);
      expect(filtered.json().items.map((item: { workerName: string }) => item.workerName)).toEqual([
        "B",
        "A",
      ]);

      const touchingEnd = await listShifts(
        app,
        `?warehouseId=${fixture.warehouseId}` +
          "&from=2026-12-15T12:00:00.000Z&to=2026-12-15T13:00:00.000Z",
      );
      expect(touchingEnd.json().items).toEqual([]);

      expect(
        (await listShifts(
          app,
          `?warehouseId=${fixture.warehouseId}` +
            "&from=2026-12-15T13:00:00.000Z&to=2026-12-15T14:00:00.000Z",
        )).json().items.map((item: { workerName: string }) => item.workerName),
      ).toEqual(["D"]);
    } finally {
      await app.close();
    }
  });

  it("aggregates closed shifts by worker and role", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const fixtures = [fixture, other];
    const app = await buildApp(fixtures, fixture.tenantId);
    const otherApp = await buildApp(fixtures, other.tenantId);
    try {
      const shifts = [
        { warehouseId: fixture.warehouseId, workerName: "Alice", role: "RECEIVER", startedAt: "2026-12-15T09:00:00.000Z", endedAt: "2026-12-15T11:00:00.000Z" },
        { warehouseId: fixture.warehouseId, workerName: "Alice", role: "RECEIVER", startedAt: "2026-12-15T12:00:00.000Z", endedAt: "2026-12-15T14:00:00.000Z" },
        { warehouseId: fixture.warehouseId, workerName: "Bob", role: "PICKER", startedAt: "2026-12-15T09:00:00.000Z", endedAt: "2026-12-15T10:30:00.000Z" },
        { warehouseId: fixture.warehouseId, workerName: "Zoe", role: "OTHER", startedAt: "2026-12-15T09:00:00.000Z", endedAt: "2026-12-15T09:20:00.000Z" },
        { warehouseId: fixture.otherWarehouseId, workerName: "Dave", role: "PACKER", startedAt: "2026-12-15T09:00:00.000Z", endedAt: "2026-12-15T10:00:00.000Z" },
        { warehouseId: fixture.warehouseId, workerName: "Carol", role: "PICKER", startedAt: "2026-12-15T09:00:00.000Z", endedAt: undefined },
        { warehouseId: fixture.warehouseId, workerName: "Eve", role: "PICKER", startedAt: "2026-12-14T23:00:00.000Z", endedAt: "2026-12-14T23:30:00.000Z" },
      ];
      for (const shift of shifts) {
        expect((await createShift(app, shift)).statusCode).toBe(201);
      }
      expect(
        (await createShift(
          otherApp,
          shiftPayload(other.warehouseId, {
            workerName: "Frank",
            startedAt: "2026-12-15T09:00:00.000Z",
            endedAt: "2026-12-15T12:00:00.000Z",
          }),
        )).statusCode,
      ).toBe(201);

      const window = "?from=2026-12-15T00:00:00.000Z&to=2026-12-16T00:00:00.000Z";
      const workers = await laborHours(
        app,
        `${window}&warehouseId=${fixture.warehouseId}&groupBy=worker`,
      );
      expect(workers.statusCode).toBe(200);
      expect(workers.json().items).toEqual([
        { key: "Alice", seconds: 14400, hours: 4 },
        { key: "Bob", seconds: 5400, hours: 1.5 },
        { key: "Zoe", seconds: 1200, hours: 0.33 },
      ]);

      const roles = await laborHours(
        app,
        `${window}&warehouseId=${fixture.warehouseId}&groupBy=role`,
      );
      expect(roles.json().items).toEqual([
        { key: "RECEIVER", seconds: 14400, hours: 4 },
        { key: "PICKER", seconds: 5400, hours: 1.5 },
        { key: "OTHER", seconds: 1200, hours: 0.33 },
      ]);

      expect(
        (await laborHours(app, `${window}&groupBy=worker`)).json().items,
      ).toEqual([
        { key: "Alice", seconds: 14400, hours: 4 },
        { key: "Bob", seconds: 5400, hours: 1.5 },
        { key: "Dave", seconds: 3600, hours: 1 },
        { key: "Zoe", seconds: 1200, hours: 0.33 },
      ]);
      expect(
        (await laborHours(otherApp, `${window}&groupBy=worker`)).json().items,
      ).toEqual([{ key: "Frank", seconds: 10800, hours: 3 }]);
    } finally {
      await app.close();
      await otherApp.close();
    }
  });

  it("validates payloads and scopes permissions by tenant", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const fixtures = [fixture, other];
    const app = await buildApp(fixtures, fixture.tenantId);
    const readOnly = await buildApp(fixtures, fixture.tenantId, ["warehouse:read"]);
    const noRead = await buildApp(fixtures, fixture.tenantId, []);
    const otherApp = await buildApp(fixtures, other.tenantId, ["warehouse:read", "warehouse:write"]);
    try {
      expect((await createShift(app, shiftPayload(randomUUID()))).statusCode).toBe(404);
      expect(
        (await createShift(app, shiftPayload(fixture.warehouseId, { endedAt: "2026-12-15T08:00:00.000Z" })))
          .statusCode,
      ).toBe(400);
      expect(
        (await createShift(app, shiftPayload(fixture.warehouseId, { role: "DRIVER" }))).statusCode,
      ).toBe(400);
      expect(
        (await createShift(app, shiftPayload(fixture.warehouseId, { note: "x".repeat(501) }))).statusCode,
      ).toBe(400);

      const created = await createShift(app, shiftPayload(fixture.warehouseId));
      expect(created.statusCode).toBe(201);
      expect((await patchShift(otherApp, created.json().id, { role: "PICKER" })).statusCode).toBe(404);
      expect((await deleteShift(otherApp, created.json().id)).statusCode).toBe(404);
      expect((await listShifts(otherApp)).json().items).toEqual([]);
      expect(
        (await laborHours(
          otherApp,
          "?from=2026-12-15T00:00:00.000Z&to=2026-12-16T00:00:00.000Z&groupBy=worker",
        )).json().items,
      ).toEqual([]);

      expect((await listShifts(app, "?from=2026-12-16T00:00:00.000Z&to=2026-12-15T00:00:00.000Z")).statusCode).toBe(400);
      expect(
        (await laborHours(app, "?from=2026-12-15T00:00:00.000Z&groupBy=worker")).statusCode,
      ).toBe(400);
      expect(
        (await laborHours(
          app,
          "?from=2026-12-15T00:00:00.000Z&to=2026-12-16T00:00:00.000Z&groupBy=team",
        )).statusCode,
      ).toBe(400);

      expect((await createShift(readOnly, shiftPayload(fixture.warehouseId))).statusCode).toBe(403);
      expect((await patchShift(readOnly, created.json().id, { role: "PICKER" })).statusCode).toBe(403);
      expect((await deleteShift(readOnly, created.json().id)).statusCode).toBe(403);
      expect((await listShifts(noRead)).statusCode).toBe(403);
      expect(
        (await laborHours(
          noRead,
          "?from=2026-12-15T00:00:00.000Z&to=2026-12-16T00:00:00.000Z&groupBy=worker",
        )).statusCode,
      ).toBe(403);
    } finally {
      await app.close();
      await readOnly.close();
      await noRead.close();
      await otherApp.close();
    }
  });
});
