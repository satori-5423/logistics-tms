import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type {
  AppConfig,
  Db,
  ModuleContext,
  Permission,
  Ports,
  Principal,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOrderRoutes } from "./routes.ts";

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const customerId = "11111111-1111-4111-8111-111111111111";
const otherCustomerId = "44444444-4444-4444-8444-444444444444";
const warehouseId = "22222222-2222-4222-8222-222222222222";
const itemId = "33333333-3333-4333-8333-333333333333";
const otherItemId = "55555555-5555-4555-8555-555555555555";
const unknownId = "99999999-9999-4999-8999-999999999999";

const now = "2026-12-09T00:00:00.000Z";

const customers = new Map([
  [customerId, { id: customerId, code: "CUS-1", name: "Aurora Retail", contactName: null, contactPhone: null, email: null, city: "Shanghai", createdAt: now }],
  [otherCustomerId, { id: otherCustomerId, code: "CUS-2", name: "Blue Harbor", contactName: null, contactPhone: null, email: null, city: "Ningbo", createdAt: now }],
]);

const warehouses = new Map([
  [warehouseId, { id: warehouseId, code: "WH-1", name: "Shanghai DC", city: "Shanghai", address: null, active: true, createdAt: now }],
]);

const items = new Map([
  [itemId, { id: itemId, sku: "SKU-1", name: "Widget", unit: "PCS", weightKg: 1, volumeM3: 0.1, batchTracked: false, expiryTracked: false }],
  [otherItemId, { id: otherItemId, sku: "SKU-2", name: "Gadget", unit: "PCS", weightKg: 1, volumeM3: 0.1, batchTracked: false, expiryTracked: false }],
]);

interface FakeState {
  orders: Array<Record<string, unknown>>;
  lines: Array<Record<string, unknown>>;
  events: Array<{ name: string; payload: unknown }>;
  nextSequence: number;
}

function createState(): FakeState {
  return { orders: [], lines: [], events: [], nextSequence: 0 };
}

function createContext(state: FakeState): ModuleContext {
  const db = {
    async query(text: string, params?: unknown[]) {
      if (text.includes("insert into orders.sales_order_line")) {
        const [id, orderIdValue, itemIdValue, itemName, quantity, batch, expiryDate] = params as unknown[];
        const row = {
          id,
          order_id: orderIdValue,
          item_id: itemIdValue,
          item_name: itemName,
          quantity,
          batch,
          expiry_date: expiryDate,
        };
        state.lines.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (text.includes("insert into orders.sales_order")) {
        const [id, tenant, reference, customer, warehouse, requestedDate, remark] = params as unknown[];
        const row = {
          id,
          tenant_id: tenant,
          reference,
          customer_id: customer,
          warehouse_id: warehouse,
          status: "CREATED",
          requested_date: requestedDate,
          remark,
          waybill_no: null,
          created_at: now,
          updated_at: now,
        };
        state.orders.push(row);
        return { rows: [row], rowCount: 1 };
      }
      throw new Error(`unexpected query: ${text}`);
    },
  } as unknown as Db;

  const events = {
    async publish(_db: Db, event: { name: string; payload: unknown }) {
      state.events.push({ name: event.name, payload: event.payload });
    },
  };

  const mdm = {
    getCustomer: async (_tenant: string, id: string) => customers.get(id) ?? null,
    getWarehouse: async (_tenant: string, id: string) => warehouses.get(id) ?? null,
    getItem: async (_tenant: string, id: string) => items.get(id) ?? null,
    getDefaultCarrier: async () => null,
    itemNames: async () => new Map(),
    customerNames: async () => new Map(),
    warehouseNames: async () => new Map(),
  } as unknown as Ports["mdm"];

  const reference = {
    next: async () => {
      state.nextSequence += 1;
      return state.nextSequence;
    },
  } as unknown as Ports["reference"];

  const ports = { mdm, reference } as unknown as Ports;
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl: "",
    jwtSecret: "test-secret",
    defaultTenantId: tenantId,
    defaultTenantSlug: "demo",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  return {
    db,
    events,
    clock: { now: () => new Date(now) },
    config,
    ports,
  };
}

function principalWith(permissions: Permission[]): Principal {
  return { userId, tenantId, username: "staff", roles: ["staff"], permissions };
}

async function buildApp(options: { permissions?: Permission[]; state?: FakeState } = {}) {
  const state = options.state ?? createState();
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  const principal = principalWith(options.permissions ?? ["orders:read", "orders:write"]);
  app.addHook("onRequest", async (request) => {
    request.principal = principal;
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
  registerOrderRoutes(app, createContext(state));
  await app.ready();
  return { app, state };
}

const header = "customerId,warehouseId,itemId,quantity,batch,expiryDate,requestedDate,remark";

describe("POST /api/v1/orders/import", () => {
  it("imports every valid row and publishes order.created", async () => {
    const { app, state } = await buildApp();
    try {
      const csv = [
        header,
        `${customerId},${warehouseId},${itemId},5,B1,2027-01-01,2026-12-20,first`,
        `${otherCustomerId},${warehouseId},${otherItemId},2,,,,"with, comma"`,
      ].join("\n");

      const response = await app.inject({ method: "POST", url: "/api/v1/orders/import", payload: { csv } });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body).toMatchObject({ total: 2, imported: 2, failed: 0 });
      expect(body.rows).toHaveLength(2);
      expect(body.rows[0]).toMatchObject({ row: 2, status: "imported" });
      expect(body.rows[0].reference).toMatch(/^ORD-\d{4}-\d{6}$/);
      expect(body.rows[1]).toMatchObject({ row: 3, status: "imported" });

      expect(state.orders).toHaveLength(2);
      expect(state.lines).toHaveLength(2);
      expect(state.events.map((event) => event.name)).toEqual(["order.created", "order.created"]);
      expect(state.lines[1]?.["batch"]).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("reports a missing field per row and keeps successful rows", async () => {
    const { app, state } = await buildApp();
    try {
      const csv = [
        "customerId,warehouseId,itemId,quantity",
        `${customerId},${warehouseId},${itemId},`,
        `${customerId},${warehouseId},${itemId},3`,
      ].join("\n");

      const response = await app.inject({ method: "POST", url: "/api/v1/orders/import", payload: { csv } });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body).toMatchObject({ total: 2, imported: 1, failed: 1 });
      expect(body.rows[0]).toMatchObject({ row: 2, status: "failed" });
      expect(body.rows[0].error.code).toBe("VALIDATION_FAILED");
      expect(body.rows[0].error.message).toContain("lines.0.quantity");
      expect(body.rows[1]).toMatchObject({ row: 3, status: "imported" });
      expect(state.orders).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("rejects an unknown customer for that row only", async () => {
    const { app, state } = await buildApp();
    try {
      const csv = [
        "customerId,warehouseId,itemId,quantity",
        `${unknownId},${warehouseId},${itemId},1`,
      ].join("\n");

      const response = await app.inject({ method: "POST", url: "/api/v1/orders/import", payload: { csv } });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body).toMatchObject({ total: 1, imported: 0, failed: 1 });
      expect(body.rows[0].error).toMatchObject({ code: "NOT_FOUND", message: "customer not found" });
      expect(state.orders).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it("rejects unknown goods without writing the order", async () => {
    const { app, state } = await buildApp();
    try {
      const csv = [
        "customerId,warehouseId,itemId,quantity",
        `${customerId},${warehouseId},${unknownId},1`,
      ].join("\n");

      const response = await app.inject({ method: "POST", url: "/api/v1/orders/import", payload: { csv } });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.rows[0].error).toMatchObject({
        code: "NOT_FOUND",
        message: `item not found: ${unknownId}`,
      });
      expect(state.orders).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it("rejects a csv without the required header columns", async () => {
    const { app } = await buildApp();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/orders/import",
        payload: { csv: "customerId,itemId,quantity\nabc,def,1" },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatchObject({
        code: "VALIDATION_FAILED",
        message: "missing required columns: warehouseId",
      });
    } finally {
      await app.close();
    }
  });

  it("rejects more than 500 data rows", async () => {
    const { app } = await buildApp();
    try {
      const rows = Array.from(
        { length: 501 },
        () => `${customerId},${warehouseId},${itemId},1`,
      );
      const csv = ["customerId,warehouseId,itemId,quantity", ...rows].join("\n");

      const response = await app.inject({ method: "POST", url: "/api/v1/orders/import", payload: { csv } });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.message).toBe("csv has 501 data rows; maximum is 500");
    } finally {
      await app.close();
    }
  });

  it("rejects a csv larger than 2 MiB", async () => {
    const { app } = await buildApp();
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/orders/import",
        payload: { csv: "a".repeat(2 * 1024 * 1024 + 1) },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.message).toBe("csv exceeds 2097152 bytes");
    } finally {
      await app.close();
    }
  });

  it("requires orders:write", async () => {
    const { app } = await buildApp({ permissions: ["orders:read"] });
    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/orders/import",
        payload: { csv: "customerId,warehouseId,itemId,quantity" },
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error).toMatchObject({
        code: "FORBIDDEN",
        message: "missing permission: orders:write",
      });
    } finally {
      await app.close();
    }
  });
});
