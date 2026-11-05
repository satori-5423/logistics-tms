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

describeWithDb("order split and merge", () => {
  const tenantId = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const warehouseA = randomUUID();
  const warehouseB = randomUUID();
  const itemA = randomUUID();
  const itemB = randomUUID();
  const itemC = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

  const staff: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "staff",
    roles: ["staff"],
    permissions: ["orders:read", "orders:write"],
  };

  let pool: Pool;
  let sequence = 0;
  let events: Array<{ name: string; tenantId: string; payload: unknown }> = [];
  let audits: Array<Record<string, unknown>> = [];
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await pool.query(`delete from orders.sales_order where tenant_id = $1`, [tenantId]);
    events = [];
    audits = [];
    sequence = 0;
  });

  afterAll(async () => {
    await pool.end();
  });

  async function buildApp(): Promise<FastifyInstance> {
    const app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = staff;
    });
    app.setErrorHandler((rawError, _request, reply) => {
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
        publish: async (_db: unknown, event: { name: string; tenantId: string; payload: unknown }) => {
          events.push(event);
        },
      },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: true,
      },
      ports: {
        mdm: {
          customerNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, "Customer"])),
          warehouseNames: async (_tenantId: string, ids: string[]) => new Map(ids.map((id) => [id, "Warehouse"])),
        },
        reference: {
          next: async () => {
            sequence += 1;
            return sequence;
          },
        },
        audit: {
          record: async (input: Record<string, unknown>) => {
            audits.push(input);
          },
        },
      },
    } as unknown as ModuleContext;

    registerOrderRoutes(app, ctx);
    await app.ready();
    apps.push(app);
    return app;
  }

  interface InsertOrderInput {
    status?: string;
    customerId?: string;
    warehouseId?: string;
    requestedDate?: string | null;
    remark?: string | null;
    lines: Array<{
      itemId: string;
      itemName: string;
      quantity: number;
      batch?: string | null;
      expiryDate?: string | null;
    }>;
  }

  async function insertOrder(input: InsertOrderInput): Promise<{ orderId: string; lineIds: string[] }> {
    const orderId = randomUUID();
    await pool.query(
      `insert into orders.sales_order
         (id, tenant_id, reference, customer_id, warehouse_id, status, requested_date, remark)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        orderId,
        tenantId,
        `ORD-${orderId}`,
        input.customerId ?? customerA,
        input.warehouseId ?? warehouseA,
        input.status ?? "CREATED",
        input.requestedDate ?? null,
        input.remark ?? null,
      ],
    );
    const lineIds: string[] = [];
    for (const line of input.lines) {
      const lineId = randomUUID();
      await pool.query(
        `insert into orders.sales_order_line
           (id, order_id, item_id, item_name, quantity, batch, expiry_date)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [lineId, orderId, line.itemId, line.itemName, line.quantity, line.batch ?? null, line.expiryDate ?? null],
      );
      lineIds.push(lineId);
    }
    return { orderId, lineIds };
  }

  async function orderStatus(orderId: string): Promise<string | undefined> {
    const { rows } = await pool.query<{ status: string }>(
      `select status from orders.sales_order where tenant_id = $1 and id = $2`,
      [tenantId, orderId],
    );
    return rows[0]?.status;
  }

  it("splits selected quantities into a new CREATED order", async () => {
    const app = await buildApp();
    const { orderId, lineIds } = await insertOrder({
      lines: [
        { itemId: itemA, itemName: "Widget", quantity: 5 },
        { itemId: itemB, itemName: "Gadget", quantity: 3 },
      ],
    });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/split`,
      payload: { lines: [{ lineId: lineIds[0], quantity: 2 }] },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      sourceOrder: { id: string; status: string; lines: Array<{ id: string; quantity: number }> };
      newOrder: { id: string; status: string; customerId: string; warehouseId: string; lines: Array<{ itemId: string; quantity: number }> };
    };
    expect(body.sourceOrder.id).toBe(orderId);
    expect(body.sourceOrder.status).toBe("CREATED");
    expect(body.sourceOrder.lines.find((line) => line.id === lineIds[0])?.quantity).toBe(3);
    expect(body.sourceOrder.lines.find((line) => line.id === lineIds[1])?.quantity).toBe(3);
    expect(body.newOrder.status).toBe("CREATED");
    expect(body.newOrder.customerId).toBe(customerA);
    expect(body.newOrder.warehouseId).toBe(warehouseA);
    expect(body.newOrder.lines).toEqual([{ id: expect.any(String), itemId: itemA, itemName: "Widget", quantity: 2, batch: null, expiryDate: null }]);
    expect(await orderStatus(orderId)).toBe("CREATED");
    expect(await orderStatus(body.newOrder.id)).toBe("CREATED");
    expect(audits).toEqual([
      {
        tenantId,
        actorUserId: staff.userId,
        action: "order.split",
        entity: "order",
        entityId: orderId,
        data: { newOrderId: body.newOrder.id, newReference: expect.any(String), lines: [{ lineId: lineIds[0], quantity: 2 }] },
      },
    ]);
    expect(events).toEqual([
      {
        name: "order.created",
        tenantId,
        payload: expect.objectContaining({ orderId: body.newOrder.id, lineCount: 1 }),
      },
    ]);
  });

  it("rejects splitting an order that is not CREATED", async () => {
    const app = await buildApp();
    const { orderId, lineIds } = await insertOrder({
      status: "ALLOCATED",
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 2 }],
    });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/split`,
      payload: { lines: [{ lineId: lineIds[0], quantity: 1 }] },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error).toMatchObject({ code: "CONFLICT" });
    expect(await orderStatus(orderId)).toBe("ALLOCATED");
    expect(audits).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("rejects split quantities larger than the source line", async () => {
    const app = await buildApp();
    const { orderId, lineIds } = await insertOrder({
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 2 }],
    });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/split`,
      payload: { lines: [{ lineId: lineIds[0], quantity: 3 }] },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await orderStatus(orderId)).toBe("CREATED");
    expect(audits).toHaveLength(0);
  });

  it("merges CREATED orders and cancels the sources", async () => {
    const app = await buildApp();
    const first = await insertOrder({
      requestedDate: "2026-12-20",
      remark: "same note",
      lines: [
        { itemId: itemA, itemName: "Widget", quantity: 2 },
        { itemId: itemB, itemName: "Gadget", quantity: 1 },
      ],
    });
    const second = await insertOrder({
      requestedDate: "2026-12-18",
      remark: "same note",
      lines: [
        { itemId: itemA, itemName: "Widget", quantity: 3 },
        { itemId: itemC, itemName: "Doohickey", quantity: 4 },
      ],
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/orders/merge",
      payload: { orderIds: [first.orderId, second.orderId] },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      order: {
        id: string;
        status: string;
        requestedDate: string;
        remark: string;
        lines: Array<{ itemId: string; quantity: number }>;
      };
      cancelledOrderIds: string[];
    };
    expect(body.order.status).toBe("CREATED");
    expect(body.order.requestedDate).toBe("2026-12-18");
    expect(body.order.remark).toBe("same note");
    expect(body.order.lines).toHaveLength(3);
    expect(body.order.lines.find((line) => line.itemId === itemA)?.quantity).toBe(5);
    expect(body.cancelledOrderIds).toEqual([first.orderId, second.orderId]);
    expect(await orderStatus(first.orderId)).toBe("CANCELLED");
    expect(await orderStatus(second.orderId)).toBe("CANCELLED");
    expect(await orderStatus(body.order.id)).toBe("CREATED");

    expect(audits).toEqual([
      {
        tenantId,
        actorUserId: staff.userId,
        action: "order.merge",
        entity: "order",
        entityId: body.order.id,
        data: { sourceOrderIds: [first.orderId, second.orderId], newReference: expect.any(String) },
      },
    ]);
    expect(events.map((event) => event.name)).toEqual(["order.created", "order.cancelled", "order.cancelled"]);
    const cancelled = events.filter((event) => event.name === "order.cancelled");
    expect(cancelled.map((event) => (event.payload as { reason?: string }).reason)).toEqual([
      expect.stringContaining("merged into"),
      expect.stringContaining("merged into"),
    ]);
  });

  it("rejects merging orders with different customers", async () => {
    const app = await buildApp();
    const first = await insertOrder({ lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }] });
    const second = await insertOrder({
      customerId: customerB,
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/orders/merge",
      payload: { orderIds: [first.orderId, second.orderId] },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().error).toMatchObject({ code: "UNPROCESSABLE" });
    expect(await orderStatus(first.orderId)).toBe("CREATED");
    expect(await orderStatus(second.orderId)).toBe("CREATED");
    expect(audits).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("rejects merging orders with different warehouses", async () => {
    const app = await buildApp();
    const first = await insertOrder({ lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }] });
    const second = await insertOrder({
      warehouseId: warehouseB,
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/orders/merge",
      payload: { orderIds: [first.orderId, second.orderId] },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().error).toMatchObject({ code: "UNPROCESSABLE" });
    expect(await orderStatus(first.orderId)).toBe("CREATED");
    expect(await orderStatus(second.orderId)).toBe("CREATED");
  });

  it("rejects merging orders that are not all CREATED", async () => {
    const app = await buildApp();
    const first = await insertOrder({ lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }] });
    const second = await insertOrder({
      status: "ALLOCATED",
      lines: [{ itemId: itemA, itemName: "Widget", quantity: 1 }],
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/orders/merge",
      payload: { orderIds: [first.orderId, second.orderId] },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error).toMatchObject({ code: "CONFLICT" });
    expect(await orderStatus(first.orderId)).toBe("CREATED");
    expect(await orderStatus(second.orderId)).toBe("ALLOCATED");
    expect(audits).toHaveLength(0);
  });
});
