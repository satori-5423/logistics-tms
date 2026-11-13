import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { createOrderEventHandlers } from "./events.ts";
import { registerOrderRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("order revisions", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const itemA = randomUUID();
  const itemB = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

  const staffA: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "staff-a",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };
  const staffB: Principal = {
    userId: randomUUID(),
    tenantId: tenantB,
    username: "staff-b",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };
  const customerViewer: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    customerId,
  };
  const otherCustomerViewer: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "other-customer",
    roles: ["customer"],
    permissions: [],
    customerId: randomUUID(),
  };

  let pool: Pool;
  let app: FastifyInstance | undefined;
  let appCtx: ModuleContext | undefined;
  let sequence = 0;
  let auditRecords: Array<Record<string, unknown>> = [];
  let events: Array<{ name: string; payload: unknown }> = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    appCtx = undefined;
    await pool.query(`delete from orders.sales_order where tenant_id in ($1, $2)`, [tenantA, tenantB]);
    sequence = 0;
    auditRecords = [];
    events = [];
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertOrder(
    tenantId: string,
    status: string,
    lines: Array<{ itemId: string; itemName: string; quantity: number }>,
  ): Promise<{ orderId: string; lineIds: string[] }> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status)
       values ($1, $2, $3, $4, $5, $6)`,
      [orderId, tenantId, `ORD-${orderId}`, customerId, warehouseId, status],
    );
    const lineIds: string[] = [];
    for (const line of lines) {
      const lineId = randomUUID();
      await pool.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity)
         values ($1, $2, $3, $4, $5)`,
        [lineId, orderId, line.itemId, line.itemName, line.quantity],
      );
      lineIds.push(lineId);
    }
    return { orderId, lineIds };
  }

  async function buildApp(as: Principal): Promise<FastifyInstance> {
    const server = Fastify();
    server.decorateRequest("principal", null);
    server.addHook("onRequest", async (request) => {
      request.principal = as;
    });
    server.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { statusCode?: number };
      if (error instanceof AppError) {
        reply.status(error.status).send({ error: { code: error.code, message: error.message } });
        return;
      }
      reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
    });

    const ctx = {
      db: pool,
      events: {
        publish: async (_db: unknown, event: { name: string; payload: unknown }) => {
          events.push(event);
        },
      },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantA,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: true,
      },
      ports: {
        mdm: {
          customerNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, "Customer"])),
          warehouseNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, "Warehouse"])),
        },
        stock: {
          checkAvailability: async () => ({ ok: true, shortages: [] }),
          allocate: async () => undefined,
          release: async () => undefined,
          commit: async () => undefined,
        },
        audit: {
          record: async (input: Record<string, unknown>) => {
            auditRecords.push(input);
          },
        },
        reference: {
          next: async () => {
            sequence += 1;
            return sequence;
          },
        },
      },
    } as unknown as ModuleContext;

    registerOrderRoutes(server, ctx);
    appCtx = ctx;
    await server.ready();
    app = server;
    return server;
  }

  it("writes a revision on allocate and cancel and keeps history", async () => {
    const server = await buildApp(staffA);
    const { orderId } = await insertOrder(tenantA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);

    const allocated = await server.inject({ method: "POST", url: `/api/v1/orders/${orderId}/allocate` });
    expect(allocated.statusCode).toBe(200);
    const cancelled = await server.inject({ method: "POST", url: `/api/v1/orders/${orderId}/cancel`, payload: {} });
    expect(cancelled.statusCode).toBe(200);

    const list = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions` });
    expect(list.statusCode).toBe(200);
    const body = list.json() as {
      items: Array<{
        revision: number;
        actorUserId: string;
        snapshot: { status: string; lineCount: number; lines: Array<{ itemId: string; quantity: number }> };
      }>;
    };
    expect(body.items.map((item) => item.revision)).toEqual([2, 1]);
    expect(body.items.map((item) => item.snapshot.status)).toEqual(["CANCELLED", "ALLOCATED"]);
    expect(body.items[0]?.snapshot.lines).toEqual([{ id: expect.any(String), itemId: itemA, itemName: "Widget", quantity: 2, batch: null, expiryDate: null }]);
    expect(body.items[0]?.snapshot.lineCount).toBe(1);
    expect(body.items[0]?.actorUserId).toBe(staffA.userId);

    const first = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions/1` });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ revision: 1, snapshot: { status: "ALLOCATED" } });

    const second = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions/2` });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ revision: 2, snapshot: { status: "CANCELLED" } });
  });

  it("writes a revision after splitting the source order", async () => {
    const server = await buildApp(staffA);
    const { orderId, lineIds } = await insertOrder(tenantA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 5 },
      { itemId: itemB, itemName: "Gadget", quantity: 3 },
    ]);

    const split = await server.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/split`,
      payload: { lines: [{ lineId: lineIds[0], quantity: 2 }] },
    });
    expect(split.statusCode).toBe(200);
    const newOrderId = (split.json() as { newOrder: { id: string } }).newOrder.id;

    const revisions = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions` });
    expect(revisions.statusCode).toBe(200);
    const items = (revisions.json() as {
      items: Array<{ revision: number; snapshot: { lines: Array<{ id: string; quantity: number }> } }>;
    }).items;
    expect(items).toHaveLength(1);
    expect(items[0]?.revision).toBe(1);
    expect(items[0]?.snapshot.lines.find((line) => line.id === lineIds[0])?.quantity).toBe(3);
    expect(items[0]?.snapshot.lines.find((line) => line.id === lineIds[1])?.quantity).toBe(3);

    const newOrderRevisions = await server.inject({ method: "GET", url: `/api/v1/orders/${newOrderId}/revisions` });
    expect(newOrderRevisions.statusCode).toBe(200);
    expect(newOrderRevisions.json()).toEqual({ items: [] });
  });

  it("returns 404 for unknown orders and revisions", async () => {
    const server = await buildApp(staffA);
    const { orderId } = await insertOrder(tenantA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 1 },
    ]);

    const missingOrder = await server.inject({ method: "GET", url: `/api/v1/orders/${randomUUID()}/revisions` });
    expect(missingOrder.statusCode).toBe(404);

    const missingRevision = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions/99` });
    expect(missingRevision.statusCode).toBe(404);

    const invalidRevision = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions/not-a-number` });
    expect(invalidRevision.statusCode).toBe(404);
  });

  it("keeps revisions tenant scoped", async () => {
    const { orderId } = await insertOrder(tenantA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 1 },
    ]);
    const server = await buildApp(staffB);

    const list = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions` });
    expect(list.statusCode).toBe(404);

    const one = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions/1` });
    expect(one.statusCode).toBe(404);
  });

  it("returns a creation node for an order without revisions", async () => {
    const server = await buildApp(staffA);
    const { orderId } = await insertOrder(tenantA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 1 },
    ]);

    const response = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/timeline` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [
        {
          type: "CREATED",
          revision: null,
          createdAt: expect.any(String),
          actorUserId: null,
          status: "CREATED",
          lineCount: 1,
          waybillNo: null,
        },
      ],
    });
  });

  it("returns timeline nodes in chronological order", async () => {
    const server = await buildApp(staffA);
    const { orderId } = await insertOrder(tenantA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 2 },
    ]);
    await server.inject({ method: "POST", url: `/api/v1/orders/${orderId}/allocate` });
    await server.inject({ method: "POST", url: `/api/v1/orders/${orderId}/cancel`, payload: {} });

    const response = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/timeline` });
    expect(response.statusCode).toBe(200);
    const items = (response.json() as {
      items: Array<{
        type: string;
        revision: number | null;
        actorUserId: string | null;
        status: string;
        lineCount: number;
        waybillNo: string | null;
      }>;
    }).items;
    expect(items.map((item) => item.type)).toEqual(["CREATED", "REVISION", "REVISION"]);
    expect(items.map((item) => item.revision)).toEqual([null, 1, 2]);
    expect(items.map((item) => item.status)).toEqual(["CREATED", "ALLOCATED", "CANCELLED"]);
    expect(items.map((item) => item.actorUserId)).toEqual([null, staffA.userId, staffA.userId]);
    expect(items.map((item) => item.lineCount)).toEqual([1, 1, 1]);
    expect(items.map((item) => item.waybillNo)).toEqual([null, null, null]);
  });

  it("honors customer scope on the timeline", async () => {
    const { orderId } = await insertOrder(tenantA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 1 },
    ]);
    const server = await buildApp(customerViewer);
    const allowed = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/timeline` });
    expect(allowed.statusCode).toBe(200);
    await server.close();
    app = undefined;

    const otherServer = await buildApp(otherCustomerViewer);
    const denied = await otherServer.inject({ method: "GET", url: `/api/v1/orders/${orderId}/timeline` });
    expect(denied.statusCode).toBe(404);
  });

  it("keeps the timeline tenant scoped", async () => {
    const { orderId } = await insertOrder(tenantA, "CREATED", [
      { itemId: itemA, itemName: "Widget", quantity: 1 },
    ]);
    const server = await buildApp(staffB);
    const response = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/timeline` });
    expect(response.statusCode).toBe(404);
  });

  it("writes a revision when delivery marks an order delivered", async () => {
    const server = await buildApp(staffA);
    const { orderId } = await insertOrder(tenantA, "SHIPPED", [
      { itemId: itemA, itemName: "Widget", quantity: 1 },
    ]);
    const handler = createOrderEventHandlers(appCtx!)["shipment.delivered"]!;
    await handler(
      {
        id: randomUUID(),
        name: "shipment.delivered",
        version: 1,
        tenantId: tenantA,
        occurredAt: new Date().toISOString(),
        payload: { waybillNo: "WB-1", orderId, customerId },
      },
      appCtx!,
    );

    const revisions = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions` });
    expect(revisions.statusCode).toBe(200);
    const items = (revisions.json() as {
      items: Array<{ revision: number; actorUserId: string | null; snapshot: { status: string } }>;
    }).items;
    expect(items).toHaveLength(1);
    expect(items[0]?.revision).toBe(1);
    expect(items[0]?.snapshot.status).toBe("DELIVERED");
    expect(items[0]?.actorUserId).toBeNull();
  });
});
