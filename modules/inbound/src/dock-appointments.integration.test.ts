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

function createContext(): ModuleContext {
  const mdm = {
    getWarehouse: async (_tenantId: string, id: string) => ({
      id,
      code: "WH-TEST",
      name: "Test warehouse",
      city: null,
      address: null,
      active: true,
      createdAt: "2026-12-09T00:00:00.000Z",
    }),
  } as unknown as Ports["mdm"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date() },
    config,
    ports: { mdm, audit } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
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
  registerInboundRoutes(app, createContext());
  await app.ready();
  return app;
}

interface Slot {
  warehouseId: string;
  dockCode: string;
  startsAt: string;
  endsAt: string;
  carrierName?: string;
  waybillNo?: string;
}

function slot(warehouseId: string, overrides: Partial<Slot> = {}): Slot {
  return {
    warehouseId,
    dockCode: "D1",
    startsAt: "2026-12-10T09:00:00.000Z",
    endsAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

async function createAppointment(app: Awaited<ReturnType<typeof buildApp>>, payload: Slot) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/dock-appointments", payload });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("dock appointments", () => {
  it("creates, lists and cancels an appointment", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const app = await buildApp(tenantId);
    try {
      const created = await createAppointment(
        app,
        slot(warehouseId, { carrierName: "Carrier A", waybillNo: "WB-1" }),
      );
      expect(created.statusCode).toBe(201);
      const appointment = created.json();
      expect(appointment).toMatchObject({
        warehouseId,
        dockCode: "D1",
        carrierName: "Carrier A",
        waybillNo: "WB-1",
        status: "BOOKED",
      });

      const list = await app.inject({
        method: "GET",
        url: `/api/v1/inbound/dock-appointments?warehouseId=${warehouseId}`,
      });
      expect(list.statusCode).toBe(200);
      expect(list.json().items).toHaveLength(1);
      expect(list.json().items[0].id).toBe(appointment.id);

      const cancelled = await app.inject({
        method: "PATCH",
        url: `/api/v1/inbound/dock-appointments/${appointment.id}/cancel`,
      });
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json()).toMatchObject({ id: appointment.id, status: "CANCELLED" });

      const again = await app.inject({
        method: "PATCH",
        url: `/api/v1/inbound/dock-appointments/${appointment.id}/cancel`,
      });
      expect(again.statusCode).toBe(200);
      expect(again.json().status).toBe("CANCELLED");
    } finally {
      await app.close();
    }
  });

  it("rejects overlapping bookings on the same dock and allows touching slots", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const app = await buildApp(tenantId);
    try {
      const first = await createAppointment(app, slot(warehouseId));
      expect(first.statusCode).toBe(201);

      const overlapping = await createAppointment(
        app,
        slot(warehouseId, {
          startsAt: "2026-12-10T09:30:00.000Z",
          endsAt: "2026-12-10T10:30:00.000Z",
        }),
      );
      expect(overlapping.statusCode).toBe(409);
      expect(overlapping.json().error.code).toBe("CONFLICT");
      expect(overlapping.json().error.details).toMatchObject({ reason: "dock_overlap" });
      expect(overlapping.json().error.details).not.toHaveProperty("appointmentId");
      expect(JSON.stringify(overlapping.json())).not.toContain(first.json().id);

      const touching = await createAppointment(
        app,
        slot(warehouseId, {
          startsAt: "2026-12-10T10:00:00.000Z",
          endsAt: "2026-12-10T11:00:00.000Z",
        }),
      );
      expect(touching.statusCode).toBe(201);

      const otherDock = await createAppointment(
        app,
        slot(warehouseId, {
          dockCode: "D2",
          startsAt: "2026-12-10T09:30:00.000Z",
          endsAt: "2026-12-10T10:30:00.000Z",
        }),
      );
      expect(otherDock.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it("allows rebooking a cancelled slot", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const app = await buildApp(tenantId);
    try {
      const first = await createAppointment(
        app,
        slot(warehouseId, {
          startsAt: "2026-12-10T13:00:00.000Z",
          endsAt: "2026-12-10T14:00:00.000Z",
        }),
      );
      expect(first.statusCode).toBe(201);

      const cancelled = await app.inject({
        method: "PATCH",
        url: `/api/v1/inbound/dock-appointments/${first.json().id}/cancel`,
      });
      expect(cancelled.statusCode).toBe(200);

      const rebooked = await createAppointment(
        app,
        slot(warehouseId, {
          startsAt: "2026-12-10T13:30:00.000Z",
          endsAt: "2026-12-10T14:30:00.000Z",
        }),
      );
      expect(rebooked.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it("filters the list by time window", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const app = await buildApp(tenantId);
    try {
      await createAppointment(
        app,
        slot(warehouseId, {
          dockCode: "AM",
          startsAt: "2026-12-10T09:00:00.000Z",
          endsAt: "2026-12-10T10:00:00.000Z",
        }),
      );
      const noon = await createAppointment(
        app,
        slot(warehouseId, {
          dockCode: "NOON",
          startsAt: "2026-12-10T12:00:00.000Z",
          endsAt: "2026-12-10T13:00:00.000Z",
        }),
      );
      expect(noon.statusCode).toBe(201);

      const list = await app.inject({
        method: "GET",
        url:
          `/api/v1/inbound/dock-appointments?warehouseId=${warehouseId}` +
          "&from=2026-12-10T11:30:00.000Z&to=2026-12-10T12:30:00.000Z",
      });
      expect(list.statusCode).toBe(200);
      const items = list.json().items;
      expect(items).toHaveLength(1);
      expect(items[0].dockCode).toBe("NOON");
    } finally {
      await app.close();
    }
  });

  it("scopes lists and cancellation by tenant", async () => {
    const tenantA = newTenant();
    const tenantB = newTenant();
    const warehouseId = randomUUID();
    const appA = await buildApp(tenantA);
    const appB = await buildApp(tenantB);
    try {
      const created = await createAppointment(appA, slot(warehouseId));
      expect(created.statusCode).toBe(201);
      const id = created.json().id;

      const listB = await appB.inject({
        method: "GET",
        url: `/api/v1/inbound/dock-appointments?warehouseId=${warehouseId}`,
      });
      expect(listB.statusCode).toBe(200);
      expect(listB.json().items).toEqual([]);

      const cancelB = await appB.inject({
        method: "PATCH",
        url: `/api/v1/inbound/dock-appointments/${id}/cancel`,
      });
      expect(cancelB.statusCode).toBe(404);

      const listA = await appA.inject({
        method: "GET",
        url: `/api/v1/inbound/dock-appointments?warehouseId=${warehouseId}`,
      });
      expect(listA.json().items).toHaveLength(1);
      expect(listA.json().items[0].status).toBe("BOOKED");
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("validates ranges and identifiers", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const app = await buildApp(tenantId);
    try {
      const reversed = await createAppointment(
        app,
        slot(warehouseId, {
          startsAt: "2026-12-10T10:00:00.000Z",
          endsAt: "2026-12-10T09:00:00.000Z",
        }),
      );
      expect(reversed.statusCode).toBe(400);
      expect(reversed.json().error.code).toBe("VALIDATION_FAILED");

      const missingDock = await createAppointment(
        app,
        slot(warehouseId, { dockCode: "" }),
      );
      expect(missingDock.statusCode).toBe(400);

      const badWindow = await app.inject({
        method: "GET",
        url:
          `/api/v1/inbound/dock-appointments?warehouseId=${warehouseId}` +
          "&from=2026-12-10T12:00:00.000Z&to=2026-12-10T11:00:00.000Z",
      });
      expect(badWindow.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("requires warehouse:write to create", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const app = await buildApp(tenantId, ["warehouse:read"]);
    try {
      const response = await createAppointment(app, slot(warehouseId));
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe("FORBIDDEN");
    } finally {
      await app.close();
    }
  });
});
