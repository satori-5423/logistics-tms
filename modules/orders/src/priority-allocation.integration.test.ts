import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerOrderRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const now = "2026-12-09T00:00:00.000Z";

describeWithDb("order priority and batch allocation", () => {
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
  const customer: Principal = {
    userId: randomUUID(),
    tenantId: tenantA,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    customerId,
  };

  let pool: Pool;
  let app: FastifyInstance | undefined;
  let sequence = 0;
  let events: Array<{ name: string; payload: unknown }> = [];
  const stock = new Map<string, number>();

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
    await pool.query(`delete from orders.sales_order where tenant_id in ($1, $2)`, [tenantA, tenantB]);
    sequence = 0;
    events = [];
    stock.clear();
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertOrder(input: {
    tenantId?: string;
    status?: string;
    priority?: number;
    requestedDate?: string | null;
    createdAt?: string;
    lines: Array<{ itemId: string; itemName: string; quantity: number }>;
  }): Promise<string> {
    const orderId = randomUUID();
    const createdAt = input.createdAt ?? now;
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status, priority, requested_date, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
      [
        orderId,
        input.tenantId ?? tenantA,
        `ORD-${orderId}`,
        customerId,
        warehouseId,
        input.status ?? "CREATED",
        input.priority ?? 0,
        input.requestedDate ?? null,
        createdAt,
      ],
    );
    for (const line of input.lines) {
      await pool.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity)
         values ($1, $2, $3, $4, $5)`,
        [randomUUID(), orderId, line.itemId, line.itemName, line.quantity],
      );
    }
    return orderId;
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
      clock: { now: () => new Date(now) },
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
          checkAvailability: async (_tenantId: string, _warehouseId: string, lines: Array<{ itemId: string; quantity: number }>) => {
            const shortages = lines
              .filter((line) => (stock.get(line.itemId) ?? 0) < line.quantity)
              .map((line) => ({
                itemId: line.itemId,
                requested: line.quantity,
                available: stock.get(line.itemId) ?? 0,
              }));
            return { ok: shortages.length === 0, shortages };
          },
          allocate: async (_tenantId: string, _orderId: string, _warehouseId: string, lines: Array<{ itemId: string; quantity: number }>) => {
            for (const line of lines) {
              const available = stock.get(line.itemId) ?? 0;
              if (available < line.quantity) throw new AppError("UNPROCESSABLE", "insufficient stock");
              stock.set(line.itemId, available - line.quantity);
            }
          },
          release: async () => undefined,
          commit: async () => undefined,
        },
        reference: {
          next: async () => {
            sequence += 1;
            return sequence;
          },
        },
        audit: { record: async () => undefined },
      },
    } as unknown as ModuleContext;

    registerOrderRoutes(server, ctx);
    await server.ready();
    app = server;
    return server;
  }

  it("updates priority only for CREATED orders and writes a revision", async () => {
    const server = await buildApp(staffA);
    const orderId = await insertOrder({ lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }] });

    const response = await server.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}/priority`,
      payload: { priority: 80 },
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { priority: number }).priority).toBe(80);

    const revisions = await server.inject({ method: "GET", url: `/api/v1/orders/${orderId}/revisions` });
    expect(revisions.statusCode).toBe(200);
    const items = (revisions.json() as { items: Array<{ snapshot: { priority: number } }> }).items;
    expect(items[0]?.snapshot.priority).toBe(80);

    const allocatedId = await insertOrder({
      status: "ALLOCATED",
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });
    const invalidState = await server.inject({
      method: "PATCH",
      url: `/api/v1/orders/${allocatedId}/priority`,
      payload: { priority: 10 },
    });
    expect(invalidState.statusCode).toBe(409);

    const invalidValue = await server.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}/priority`,
      payload: { priority: 101 },
    });
    expect(invalidValue.statusCode).toBe(400);
  });

  it("allocates by priority, requested date and nulls last", async () => {
    stock.set(itemA, 100);
    const low = await insertOrder({
      priority: 10,
      requestedDate: "2026-12-01",
      createdAt: "2026-12-09T00:00:05.000Z",
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });
    const medium = await insertOrder({
      priority: 50,
      requestedDate: "2026-12-20",
      createdAt: "2026-12-09T00:00:01.000Z",
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });
    const highLate = await insertOrder({
      priority: 90,
      requestedDate: "2026-12-25",
      createdAt: "2026-12-09T00:00:02.000Z",
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });
    const highEarly = await insertOrder({
      priority: 90,
      requestedDate: "2026-12-10",
      createdAt: "2026-12-09T00:00:03.000Z",
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });
    const highNull = await insertOrder({
      priority: 90,
      requestedDate: null,
      createdAt: "2026-12-09T00:00:04.000Z",
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });

    const server = await buildApp(staffA);
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/orders/allocate-batch",
      payload: { limit: 4 },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      allocated: Array<{ id: string; status: string; priority: number }>;
      skipped: unknown[];
    };
    expect(body.allocated.map((order) => order.id)).toEqual([highEarly, highLate, highNull, medium]);
    expect(body.allocated.every((order) => order.status === "ALLOCATED")).toBe(true);
    expect(body.skipped).toHaveLength(0);
    expect(body.allocated.map((order) => order.priority)).toEqual([90, 90, 90, 50]);

    const { rows } = await pool.query<{ id: string; status: string }>(
      `select id, status from orders.sales_order where id = any($1::uuid[])`,
      [[low, medium, highLate, highEarly, highNull]],
    );
    const byId = new Map(rows.map((row) => [row.id, row.status]));
    expect(byId.get(low)).toBe("CREATED");
    expect(byId.get(medium)).toBe("ALLOCATED");
    expect(events.filter((event) => event.name === "order.allocated")).toHaveLength(4);
  });

  it("skips orders with insufficient stock without rolling back earlier allocations", async () => {
    stock.set(itemB, 6);
    const first = await insertOrder({
      priority: 90,
      createdAt: "2026-12-09T00:00:01.000Z",
      lines: [{ itemId: itemB, itemName: "Gadget", quantity: 5 }],
    });
    const second = await insertOrder({
      priority: 80,
      createdAt: "2026-12-09T00:00:02.000Z",
      lines: [{ itemId: itemB, itemName: "Gadget", quantity: 2 }],
    });
    const alreadyAllocated = await insertOrder({
      status: "ALLOCATED",
      priority: 100,
      lines: [{ itemId: itemB, itemName: "Gadget", quantity: 1 }],
    });

    const server = await buildApp(staffA);
    const response = await server.inject({ method: "POST", url: "/api/v1/orders/allocate-batch", payload: {} });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      allocated: Array<{ id: string }>;
      skipped: Array<{ id: string; reference: string; reason: string }>;
    };
    expect(body.allocated.map((order) => order.id)).toEqual([first]);
    expect(body.skipped).toEqual([{ id: second, reference: expect.any(String), reason: "insufficient stock" }]);
    expect(body.allocated.some((order) => order.id === alreadyAllocated)).toBe(false);
    expect(stock.get(itemB)).toBe(1);

    const { rows } = await pool.query<{ id: string; status: string }>(
      `select id, status from orders.sales_order where id = any($1::uuid[])`,
      [[first, second, alreadyAllocated]],
    );
    const byId = new Map(rows.map((row) => [row.id, row.status]));
    expect(byId.get(first)).toBe("ALLOCATED");
    expect(byId.get(second)).toBe("CREATED");
    expect(byId.get(alreadyAllocated)).toBe("ALLOCATED");
  });

  it("requires orders:write for priority changes and batch allocation", async () => {
    const orderId = await insertOrder({ lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }] });
    const server = await buildApp(customer);

    const priority = await server.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}/priority`,
      payload: { priority: 50 },
    });
    expect(priority.statusCode).toBe(403);

    const batch = await server.inject({ method: "POST", url: "/api/v1/orders/allocate-batch", payload: {} });
    expect(batch.statusCode).toBe(403);
  });
});
