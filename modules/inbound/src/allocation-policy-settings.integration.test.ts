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
import { AllocationPolicyService } from "./allocation-policy-settings.ts";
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

const stock = new StockService(pool, async () => new Map());
const policies = new AllocationPolicyService(pool);

function createContext(warehouses: Map<string, Set<string>>): ModuleContext {
  const mdm = {
    getWarehouse: async (tenantId: string, warehouseId: string) =>
      warehouses.get(tenantId)?.has(warehouseId)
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
    clock: { now: () => new Date() },
    config,
    ports: { stock, mdm, audit } as unknown as Ports,
  };
}

function principal(tenantId: string, permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(
  warehouses: Map<string, Set<string>>,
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
  registerInboundRoutes(app, createContext(warehouses));
  await app.ready();
  return app;
}

type App = Awaited<ReturnType<typeof buildApp>>;

function putPolicy(app: App, payload: Record<string, unknown>) {
  return app.inject({ method: "PUT", url: "/api/v1/inbound/allocation-policy", payload });
}

function getPolicy(app: App, warehouseId?: string) {
  const url = warehouseId
    ? `/api/v1/inbound/allocation-policy?warehouseId=${warehouseId}`
    : "/api/v1/inbound/allocation-policy";
  return app.inject({ method: "GET", url });
}

async function insertStock(input: {
  tenantId: string;
  warehouseId: string;
  itemId: string;
  batch: string;
  quantity: number;
  expiryDate: string;
  createdAt: string;
}) {
  await pool.query(
    `insert into inbound.stock
       (id, tenant_id, warehouse_id, item_id, batch, expiry_date, qty_on_hand, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      randomUUID(),
      input.tenantId,
      input.warehouseId,
      input.itemId,
      input.batch,
      input.expiryDate,
      input.quantity,
      input.createdAt,
    ],
  );
}

async function allocationsByBatch(tenantId: string, orderId: string): Promise<Record<string, number>> {
  const { rows } = await pool.query<{ batch: string; quantity: number }>(
    `select s.batch, a.quantity
       from inbound.allocation a
       join inbound.stock s on s.id = a.stock_id
      where a.tenant_id = $1 and a.order_id = $2`,
    [tenantId, orderId],
  );
  return Object.fromEntries(rows.map((row) => [row.batch, Number(row.quantity)]));
}

afterAll(async () => {
  if (databaseReady) {
    await deleteTenantData(pool, tenants);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("allocation policy routes", () => {
  it("reads defaults and writes tenant and warehouse policies", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const app = await buildApp(new Map([[tenantId, new Set([warehouseId])]]), tenantId);
    try {
      expect((await getPolicy(app)).json()).toMatchObject({
        warehouseId: null,
        strategy: "FEFO",
        source: "DEFAULT",
        updatedAt: null,
      });

      const tenantDefault = await putPolicy(app, { strategy: "FIFO" });
      expect(tenantDefault.statusCode).toBe(200);
      expect(tenantDefault.json()).toMatchObject({
        warehouseId: null,
        strategy: "FIFO",
        source: "TENANT",
      });
      expect((await getPolicy(app)).json().strategy).toBe("FIFO");

      const override = await putPolicy(app, { warehouseId, strategy: "LIFO" });
      expect(override.statusCode).toBe(200);
      expect(override.json()).toMatchObject({
        warehouseId,
        strategy: "LIFO",
        source: "WAREHOUSE",
      });
      expect((await getPolicy(app, warehouseId)).json().strategy).toBe("LIFO");

      const inherited = await getPolicy(app, randomUUID());
      expect(inherited.json()).toMatchObject({ strategy: "FIFO", source: "TENANT" });

      const unknownWarehouse = await putPolicy(app, { warehouseId: randomUUID(), strategy: "FEFO" });
      expect(unknownWarehouse.statusCode).toBe(404);

      const invalid = await putPolicy(app, { strategy: "NEAREST" });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe("VALIDATION_FAILED");
    } finally {
      await app.close();
    }
  });

  it("isolates policies by tenant", async () => {
    const tenantA = newTenant();
    const tenantB = newTenant();
    const warehouseA = randomUUID();
    const warehouses = new Map([
      [tenantA, new Set([warehouseA])],
      [tenantB, new Set<string>()],
    ]);
    const appA = await buildApp(warehouses, tenantA);
    const appB = await buildApp(warehouses, tenantB);
    try {
      expect((await putPolicy(appA, { strategy: "FIFO" })).statusCode).toBe(200);
      expect((await putPolicy(appA, { warehouseId: warehouseA, strategy: "LIFO" })).statusCode).toBe(200);

      expect((await getPolicy(appB)).json()).toMatchObject({ strategy: "FEFO", source: "DEFAULT" });
      expect((await getPolicy(appB, warehouseA)).json()).toMatchObject({
        strategy: "FEFO",
        source: "DEFAULT",
      });

      expect((await putPolicy(appB, { strategy: "LIFO" })).statusCode).toBe(200);
      expect((await getPolicy(appA)).json().strategy).toBe("FIFO");
      expect((await getPolicy(appA, warehouseA)).json().strategy).toBe("LIFO");
      expect((await getPolicy(appB, warehouseA)).json()).toMatchObject({
        strategy: "LIFO",
        source: "TENANT",
      });
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("requires warehouse:write to update", async () => {
    const tenantId = newTenant();
    const app = await buildApp(new Map(), tenantId, ["warehouse:read"]);
    try {
      const response = await putPolicy(app, { strategy: "FIFO" });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe("FORBIDDEN");
    } finally {
      await app.close();
    }
  });
});

describe.skipIf(!databaseReady)("StockService allocation strategies", () => {
  it("uses FEFO by default, then FIFO and a warehouse LIFO override", async () => {
    const tenantId = newTenant();
    const warehouseId = randomUUID();
    const itemId = randomUUID();
    const orderId = randomUUID();
    await insertStock({
      tenantId,
      warehouseId,
      itemId,
      batch: "EARLY-RECEIPT",
      quantity: 3,
      expiryDate: "2026-12-31",
      createdAt: "2026-01-01T00:00:00Z",
    });
    await insertStock({
      tenantId,
      warehouseId,
      itemId,
      batch: "NEAR-EXPIRY",
      quantity: 2,
      expiryDate: "2026-06-30",
      createdAt: "2026-06-01T00:00:00Z",
    });
    await insertStock({
      tenantId,
      warehouseId,
      itemId,
      batch: "LATE-RECEIPT",
      quantity: 5,
      expiryDate: "2027-06-30",
      createdAt: "2026-11-01T00:00:00Z",
    });

    await stock.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 4 }]);
    await expect(allocationsByBatch(tenantId, orderId)).resolves.toEqual({
      "NEAR-EXPIRY": 2,
      "EARLY-RECEIPT": 2,
    });

    await policies.set(tenantId, { strategy: "FIFO" });
    await stock.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 4 }]);
    await expect(allocationsByBatch(tenantId, orderId)).resolves.toEqual({
      "EARLY-RECEIPT": 3,
      "NEAR-EXPIRY": 1,
    });

    await policies.set(tenantId, { warehouseId, strategy: "LIFO" });
    await stock.allocate(tenantId, orderId, warehouseId, [{ itemId, quantity: 4 }]);
    await expect(allocationsByBatch(tenantId, orderId)).resolves.toEqual({
      "LATE-RECEIPT": 4,
    });

    await expect(policies.resolve(tenantId, randomUUID())).resolves.toMatchObject({
      strategy: "FIFO",
      source: "TENANT",
    });
  });
});
