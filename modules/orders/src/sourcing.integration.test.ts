import Fastify, { type FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import type { ModuleContext, Principal, Warehouse } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOrderRoutes } from "./routes.ts";

const now = "2026-12-09T00:00:00.000Z";
const tenantA = "11111111-1111-4111-8111-111111111111";
const tenantB = "22222222-2222-4222-8222-222222222222";
const customerA = "33333333-3333-4333-8333-333333333333";
const warehouseA = "44444444-4444-4444-8444-444444444444";
const warehouseB = "55555555-5555-4555-8555-555555555555";
const warehouseC = "66666666-6666-4666-8666-666666666666";
const warehouseInactive = "77777777-7777-4777-8777-777777777777";
const warehouseOtherTenant = "88888888-8888-4888-8888-888888888888";
const itemA = "99999999-9999-4999-8999-999999999999";
const itemB = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function warehouse(id: string, name: string, active = true): Warehouse {
  return {
    id,
    code: id.slice(0, 4),
    name,
    city: "Shanghai",
    address: null,
    active,
    createdAt: now,
  };
}

const warehousesA = [
  warehouse(warehouseA, "Alpha DC"),
  warehouse(warehouseB, "Beta DC"),
  warehouse(warehouseC, "Charlie DC"),
  warehouse(warehouseInactive, "Inactive DC", false),
];
const warehousesB = [warehouse(warehouseOtherTenant, "Other DC")];

const staffA: Principal = {
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  tenantId: tenantA,
  username: "staff-a",
  roles: ["staff"],
  permissions: ["orders:read", "orders:write"],
};
const staffB: Principal = {
  userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  tenantId: tenantB,
  username: "staff-b",
  roles: ["staff"],
  permissions: ["orders:read", "orders:write"],
};
const customer: Principal = {
  userId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  tenantId: tenantA,
  username: "customer",
  roles: ["customer"],
  permissions: [],
  customerId: customerA,
};
const unboundCustomer: Principal = {
  userId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  tenantId: tenantA,
  username: "unbound",
  roles: ["customer"],
  permissions: [],
};

interface Availability {
  ok: boolean;
  shortages: Array<{ itemId: string; requested: number; available: number }>;
}

async function buildApp(
  as: Principal,
  options: {
    availability?: Map<string, Availability>;
    listWarehouses?: boolean;
    stockByItem?: Map<string, number>;
  } = {},
): Promise<FastifyInstance> {
  const app = Fastify();
  app.decorateRequest("principal", null);
  app.addHook("onRequest", async (request) => {
    request.principal = as;
  });
  app.setErrorHandler((rawError, _request, reply) => {
    const error = rawError as Error & { statusCode?: number };
    if (error instanceof AppError) {
      reply.status(error.status).send({ error: { code: error.code, message: error.message } });
      return;
    }
    reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
  });

  const availability = options.availability ?? new Map<string, Availability>();
  const ctx = {
    db: {} as unknown,
    events: { publish: async () => undefined },
    clock: { now: () => new Date(now) },
    config: {
      nodeEnv: "test",
      apiPort: 0,
      databaseUrl: "",
      jwtSecret: "test",
      defaultTenantId: tenantA,
      defaultTenantSlug: "test",
      corsOrigins: [],
      publicTrackingEnabled: true,
    },
    ports: {
      mdm: {
        ...(options.listWarehouses === false
          ? {}
          : {
              listWarehouses: async (tenantId: string) => (tenantId === tenantA ? warehousesA : warehousesB),
            }),
      },
      stock: {
        checkAvailability: async (
          _tenantId: string,
          warehouseId: string,
          lines: Array<{ itemId: string; quantity: number }>,
        ) => {
          if (options.stockByItem) {
            const shortages = lines
              .filter((line) => (options.stockByItem!.get(line.itemId) ?? 0) < line.quantity)
              .map((line) => ({
                itemId: line.itemId,
                requested: line.quantity,
                available: options.stockByItem!.get(line.itemId) ?? 0,
              }));
            return { ok: shortages.length === 0, shortages };
          }
          return availability.get(warehouseId) ?? { ok: true, shortages: [] };
        },
      },
    },
  } as unknown as ModuleContext;

  registerOrderRoutes(app, ctx);
  await app.ready();
  return app;
}

function lines() {
  return [{ itemId: itemA, quantity: 3 }];
}

describe("multi-warehouse sourcing", () => {
  it("sorts available warehouses first, then shortage total, then name", async () => {
    const availability = new Map<string, Availability>([
      [
        warehouseA,
        {
          ok: false,
          shortages: [{ itemId: itemA, requested: 3, available: 0 }],
        },
      ],
      [warehouseB, { ok: true, shortages: [] }],
      [
        warehouseC,
        {
          ok: false,
          shortages: [
            { itemId: itemA, requested: 2, available: 1 },
            { itemId: itemB, requested: 1, available: 0 },
          ],
        },
      ],
    ]);
    const app = await buildApp(staffA, { availability });
    try {
      const response = await app.inject({ method: "POST", url: "/api/v1/orders/source", payload: { lines: lines() } });
      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        items: Array<{ warehouse: Warehouse; available: boolean; shortages: unknown[] }>;
      };
      expect(body.items.map((item) => item.warehouse.name)).toEqual(["Beta DC", "Charlie DC", "Alpha DC"]);
      expect(body.items[0]?.available).toBe(true);
      expect(body.items[1]?.available).toBe(false);
      expect(body.items[1]?.shortages).toHaveLength(2);
      expect(body.items.some((item) => item.warehouse.id === warehouseInactive)).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("serves customer and staff routes with the same result", async () => {
    const availability = new Map<string, Availability>([
      [warehouseA, { ok: true, shortages: [] }],
      [warehouseB, { ok: true, shortages: [] }],
      [warehouseC, { ok: true, shortages: [] }],
    ]);
    const staffApp = await buildApp(staffA, { availability });
    const customerApp = await buildApp(customer, { availability });
    try {
      const staff = await staffApp.inject({
        method: "POST",
        url: "/api/v1/orders/source",
        payload: { lines: lines() },
      });
      const portal = await customerApp.inject({
        method: "POST",
        url: "/api/v1/customer/orders/source",
        payload: { lines: lines() },
      });
      expect(staff.statusCode).toBe(200);
      expect(portal.statusCode).toBe(200);
      expect(portal.json()).toEqual(staff.json());
    } finally {
      await staffApp.close();
      await customerApp.close();
    }
  });

  it("keeps sourcing tenant scoped", async () => {
    const app = await buildApp(staffB);
    try {
      const response = await app.inject({ method: "POST", url: "/api/v1/orders/source", payload: { lines: lines() } });
      expect(response.statusCode).toBe(200);
      const body = response.json() as { items: Array<{ warehouse: Warehouse }> };
      expect(body.items.map((item) => item.warehouse.id)).toEqual([warehouseOtherTenant]);
    } finally {
      await app.close();
    }
  });

  it("rejects empty or oversized line sets", async () => {
    const app = await buildApp(staffA);
    try {
      const empty = await app.inject({ method: "POST", url: "/api/v1/orders/source", payload: { lines: [] } });
      expect(empty.statusCode).toBe(400);

      const oversized = await app.inject({
        method: "POST",
        url: "/api/v1/orders/source",
        payload: { lines: Array.from({ length: 501 }, () => ({ itemId: itemA, quantity: 1 })) },
      });
      expect(oversized.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("enforces route permissions and customer binding", async () => {
    const customerOnStaff = await buildApp(customer);
    const staffOnCustomer = await buildApp(staffA);
    const unbound = await buildApp(unboundCustomer);
    try {
      const staffRoute = await customerOnStaff.inject({
        method: "POST",
        url: "/api/v1/orders/source",
        payload: { lines: lines() },
      });
      expect(staffRoute.statusCode).toBe(403);

      const customerRoute = await staffOnCustomer.inject({
        method: "POST",
        url: "/api/v1/customer/orders/source",
        payload: { lines: lines() },
      });
      expect(customerRoute.statusCode).toBe(403);

      const unboundRoute = await unbound.inject({
        method: "POST",
        url: "/api/v1/customer/orders/source",
        payload: { lines: lines() },
      });
      expect(unboundRoute.statusCode).toBe(403);
    } finally {
      await customerOnStaff.close();
      await staffOnCustomer.close();
      await unbound.close();
    }
  });

  it("aggregates duplicate item and batch lines before checking availability", async () => {
    const app = await buildApp(staffA, { stockByItem: new Map([[itemA, 5]]) });
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/orders/source",
        payload: {
          lines: [
            { itemId: itemA, quantity: 3 },
            { itemId: itemA, quantity: 3 },
          ],
        },
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as {
        items: Array<{
          available: boolean;
          shortages: Array<{ itemId: string; requested: number; available: number }>;
        }>;
      };
      expect(body.items).toHaveLength(3);
      expect(body.items.every((item) => item.available === false)).toBe(true);
      expect(body.items[0]?.shortages).toEqual([{ itemId: itemA, requested: 6, available: 5 }]);
    } finally {
      await app.close();
    }
  });

  it("returns a clear error when listWarehouses is unavailable", async () => {
    const app = await buildApp(staffA, { listWarehouses: false });
    try {
      const response = await app.inject({ method: "POST", url: "/api/v1/orders/source", payload: { lines: lines() } });
      expect(response.statusCode).toBe(422);
      expect(response.json().error).toMatchObject({ code: "UNPROCESSABLE" });
    } finally {
      await app.close();
    }
  });
});
