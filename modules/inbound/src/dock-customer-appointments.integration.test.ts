import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import type {
  AppConfig,
  ModuleContext,
  Permission,
  Ports,
  Principal,
  Waybill,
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
  customers: { a: string; b: string };
}

function newFixture(): Fixture {
  return { tenantId: newTenant(), warehouseId: randomUUID(), customers: { a: randomUUID(), b: randomUUID() } };
}

function buildWaybills(fixtures: Fixture[]): Map<string, Waybill> {
  const waybills = new Map<string, Waybill>();
  for (const fixture of fixtures) {
    for (const [suffix, customerId] of Object.entries(fixture.customers)) {
      const waybillNo = `WB-${fixture.tenantId.slice(0, 4)}-${suffix}`;
      waybills.set(waybillNo, {
        id: randomUUID(),
        tenantId: fixture.tenantId,
        waybillNo,
        orderId: randomUUID(),
        customerId,
        carrierId: randomUUID(),
        carrierName: "Carrier",
        status: "CREATED",
        originCity: "Shanghai",
        destinationCity: "Ningbo",
        estimatedDelivery: null,
        createdAt: "2026-12-12T00:00:00.000Z",
      });
    }
  }
  return waybills;
}

function createContext(fixtures: Fixture[], waybills: Map<string, Waybill>): ModuleContext {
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
      const fixture = fixtures.find((entry) => entry.tenantId === tenantId);
      const match =
        fixture && (fixture.customers.a === customerId || fixture.customers.b === customerId);
      return match
        ? {
            id: customerId,
            code: "CUS-1",
            name: "Customer",
            contactName: null,
            contactPhone: null,
            email: null,
            city: "Shanghai",
            createdAt: "2026-12-09T00:00:00.000Z",
          }
        : null;
    },
  } as unknown as Ports["mdm"];
  const transport = {
    getByWaybillNo: async (tenantId: string, waybillNo: string) => {
      const waybill = waybills.get(waybillNo);
      return waybill && waybill.tenantId === tenantId ? waybill : null;
    },
  } as unknown as Ports["transport"];
  const audit = { record: async () => undefined } as unknown as Ports["audit"];
  return {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-12T04:00:00.000Z") },
    config,
    ports: { mdm, transport, audit } as unknown as Ports,
  };
}

function principal(
  tenantId: string,
  permissions: Permission[],
  customerId?: string,
): Principal {
  return {
    userId,
    tenantId,
    username: customerId ? "customer" : "warehouse-user",
    roles: customerId ? ["customer"] : ["warehouse"],
    permissions,
    ...(customerId ? { customerId } : {}),
  };
}

async function buildApp(
  fixtures: Fixture[],
  waybills: Map<string, Waybill>,
  tenantId: string,
  options: { permissions?: Permission[]; customerId?: string } = {},
) {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const caller = principal(tenantId, options.permissions ?? [], options.customerId);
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
  registerInboundRoutes(app, createContext(fixtures, waybills));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

function slot(warehouseId: string, overrides: Record<string, unknown> = {}) {
  return {
    warehouseId,
    dockCode: "D1",
    startsAt: "2026-12-13T09:00:00.000Z",
    endsAt: "2026-12-13T10:00:00.000Z",
    ...overrides,
  };
}

function customerCreate(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/customer/appointments", payload });
}

function customerList(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/customer/appointments${query}` });
}

function customerCancel(app: App, id: string) {
  return app.inject({ method: "PATCH", url: `/api/v1/customer/appointments/${id}/cancel` });
}

function staffCreate(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/v1/inbound/dock-appointments", payload });
}

function staffList(app: App, query = "") {
  return app.inject({ method: "GET", url: `/api/v1/inbound/dock-appointments${query}` });
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("customer dock appointments", () => {
  it("lets customers book, list and cancel only their own appointments", async () => {
    const fixture = newFixture();
    const waybills = buildWaybills([fixture]);
    const appA = await buildApp([fixture], waybills, fixture.tenantId, {
      customerId: fixture.customers.a,
    });
    const appB = await buildApp([fixture], waybills, fixture.tenantId, {
      customerId: fixture.customers.b,
    });
    const staff = await buildApp([fixture], waybills, fixture.tenantId, {
      permissions: ["warehouse:read", "warehouse:write"],
    });
    try {
      const waybillNo = [...waybills.entries()].find(
        ([, waybill]) => waybill.customerId === fixture.customers.a,
      )![0];
      const created = await customerCreate(appA, { ...slot(fixture.warehouseId), waybillNo });
      expect(created.statusCode).toBe(201);
      const appointment = created.json();
      expect(appointment).toMatchObject({
        warehouseId: fixture.warehouseId,
        customerId: fixture.customers.a,
        waybillNo,
        status: "BOOKED",
      });

      expect((await customerList(appA)).json().items).toHaveLength(1);
      expect((await customerList(appB)).json().items).toEqual([]);

      const staffFiltered = await staffList(staff, `?customerId=${fixture.customers.a}`);
      expect(staffFiltered.json().items).toHaveLength(1);
      expect((await staffList(staff)).json().items).toHaveLength(1);

      const cancelled = await customerCancel(appA, appointment.id);
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().status).toBe("CANCELLED");

      const repeated = await customerCancel(appA, appointment.id);
      expect(repeated.statusCode).toBe(409);
      expect(repeated.json().error.code).toBe("CONFLICT");

      expect((await customerCancel(appB, appointment.id)).statusCode).toBe(404);
    } finally {
      await appA.close();
      await appB.close();
      await staff.close();
    }
  });

  it("validates waybill ownership and forces the authenticated customer", async () => {
    const fixture = newFixture();
    const waybills = buildWaybills([fixture]);
    const appA = await buildApp([fixture], waybills, fixture.tenantId, {
      customerId: fixture.customers.a,
    });
    try {
      const waybillNoA = [...waybills.entries()].find(
        ([, waybill]) => waybill.customerId === fixture.customers.a,
      )![0];
      const waybillNoB = [...waybills.entries()].find(
        ([, waybill]) => waybill.customerId === fixture.customers.b,
      )![0];

      expect(
        (await customerCreate(appA, { ...slot(fixture.warehouseId), waybillNo: waybillNoB })).statusCode,
      ).toBe(404);
      expect(
        (await customerCreate(appA, { ...slot(fixture.warehouseId), waybillNo: "WB-MISSING" })).statusCode,
      ).toBe(404);

      const created = await customerCreate(appA, {
        ...slot(fixture.warehouseId),
        // Body-supplied customer ids are ignored.
        customerId: fixture.customers.b,
      });
      expect(created.statusCode).toBe(201);
      expect(created.json().customerId).toBe(fixture.customers.a);
      expect(created.json().waybillNo).toBeNull();

      // Keep the unused helper value meaningful for coverage of both waybills.
      expect(waybillNoA).toContain("WB-");
    } finally {
      await appA.close();
    }
  });

  it("supports staff customer filters and optional customer assignment", async () => {
    const fixture = newFixture();
    const waybills = buildWaybills([fixture]);
    const staff = await buildApp([fixture], waybills, fixture.tenantId, {
      permissions: ["warehouse:read", "warehouse:write"],
    });
    try {
      const unassigned = await staffCreate(staff, slot(fixture.warehouseId));
      expect(unassigned.statusCode).toBe(201);
      expect(unassigned.json().customerId).toBeNull();

      const assigned = await staffCreate(staff, {
        ...slot(fixture.warehouseId, {
          dockCode: "D2",
          startsAt: "2026-12-13T11:00:00.000Z",
          endsAt: "2026-12-13T12:00:00.000Z",
        }),
        customerId: fixture.customers.a,
      });
      expect(assigned.statusCode).toBe(201);
      expect(assigned.json().customerId).toBe(fixture.customers.a);

      expect(
        (await staffCreate(staff, {
          ...slot(fixture.warehouseId, { dockCode: "D3" }),
          customerId: randomUUID(),
        })).statusCode,
      ).toBe(404);

      expect(
        (await staffList(staff, `?customerId=${fixture.customers.a}`)).json().items,
      ).toHaveLength(1);
      expect((await staffList(staff)).json().items).toHaveLength(2);
    } finally {
      await staff.close();
    }
  });

  it("keeps conflicts and tenants isolated while allowing another dock", async () => {
    const fixture = newFixture();
    const other = newFixture();
    const fixtures = [fixture, other];
    const waybills = buildWaybills(fixtures);
    const appA = await buildApp(fixtures, waybills, fixture.tenantId, {
      customerId: fixture.customers.a,
    });
    const appB = await buildApp(fixtures, waybills, fixture.tenantId, {
      customerId: fixture.customers.b,
    });
    const appOther = await buildApp(fixtures, waybills, other.tenantId, {
      customerId: other.customers.a,
    });
    try {
      const first = await customerCreate(appA, slot(fixture.warehouseId));
      expect(first.statusCode).toBe(201);
      const conflict = await customerCreate(
        appB,
        slot(fixture.warehouseId, {
          startsAt: "2026-12-13T09:30:00.000Z",
          endsAt: "2026-12-13T10:30:00.000Z",
        }),
      );
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json().error.details).toMatchObject({ reason: "dock_overlap" });
      expect(conflict.json().error.details).not.toHaveProperty("appointmentId");
      expect(JSON.stringify(conflict.json())).not.toContain(first.json().id);
      expect(
        (await customerCreate(
          appB,
          slot(fixture.warehouseId, { dockCode: "D2" }),
        )).statusCode,
      ).toBe(201);
      expect(
        (await customerCreate(appOther, slot(other.warehouseId))).statusCode,
      ).toBe(201);

      expect((await customerList(appOther)).json().items).toHaveLength(1);
      expect((await customerList(appA)).json().items).toHaveLength(1);
    } finally {
      await appA.close();
      await appB.close();
      await appOther.close();
    }
  });

  it("requires an authenticated customer and validates query/warehouse input", async () => {
    const fixture = newFixture();
    const waybills = buildWaybills([fixture]);
    const staff = await buildApp([fixture], waybills, fixture.tenantId, {
      permissions: ["warehouse:read", "warehouse:write"],
    });
    const appA = await buildApp([fixture], waybills, fixture.tenantId, {
      customerId: fixture.customers.a,
    });
    try {
      expect((await customerList(staff)).statusCode).toBe(403);
      expect((await customerCreate(staff, slot(fixture.warehouseId))).statusCode).toBe(403);
      expect((await customerCancel(staff, randomUUID())).statusCode).toBe(403);

      expect(
        (await customerList(
          appA,
          "?from=2026-12-13T12:00:00.000Z&to=2026-12-13T11:00:00.000Z",
        )).statusCode,
      ).toBe(400);
      expect((await customerList(appA, "?warehouseId=nope")).statusCode).toBe(400);
      expect(
        (await customerCreate(appA, {
          ...slot(randomUUID()),
        })).statusCode,
      ).toBe(404);
      expect(
        (await customerCreate(appA, {
          ...slot(fixture.warehouseId),
          startsAt: "2026-12-13T10:00:00.000Z",
          endsAt: "2026-12-13T09:00:00.000Z",
        })).statusCode,
      ).toBe(400);
    } finally {
      await staff.close();
      await appA.close();
    }
  });
});
