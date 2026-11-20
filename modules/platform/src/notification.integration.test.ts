import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AnyDomainEvent, AppConfig, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { createPlatformEventHandlers } from "./events.ts";
import { registerNotificationRoutes } from "./notification-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

describeWithDb("in-app notifications", () => {
  const tenantId = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const orderCustomers = new Map<string, string>();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "test-only-secret-0123456789abcdef0123456789abcdef",
    defaultTenantId: tenantId,
    defaultTenantSlug: "notifications",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let a1: UserRow;
  let a2: UserRow;
  let b1: UserRow;
  let inactive: UserRow;
  let unbound: UserRow;
  let a1Token: string;
  let a2Token: string;
  let b1Token: string;
  let notificationContext: ModuleContext;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
      tenantId,
      `notifications-${tenantId.slice(0, 8)}`,
      "Notifications test",
    ]);

    service = createPlatformService(pool, config);
    a1 = await createUser("a1");
    a2 = await createUser("a2");
    b1 = await createUser("b1");
    inactive = await createUser("inactive");
    unbound = await createUser("unbound");

    await pool.query(
      `update platform.app_user set customer_id = $1, customer_status = 'active' where id = any($2::uuid[])`,
      [customerA, [a1.id, a2.id, inactive.id]],
    );
    await pool.query(
      `update platform.app_user set customer_id = $1, customer_status = 'active' where id = $2`,
      [customerB, b1.id],
    );
    await pool.query(`update platform.app_user set active = false where id = $1`, [inactive.id]);

    a1Token = await tokenFor(a1);
    a2Token = await tokenFor(a2);
    b1Token = await tokenFor(b1);

    app = Fastify({ logger: false });
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      const header = request.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) return;
      request.principal = await service.authenticate(header.slice("Bearer ".length));
    });
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) {
        reply.code(error.status).send({
          error: { code: error.code, message: error.message, details: error.details },
        });
        return;
      }
      reply.code(500).send({ error: { code: "INTERNAL", message: "internal server error" } });
    });

    notificationContext = {
      db: pool,
      config,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      ports: {
        mdm: { getCustomer: async () => null },
        orders: {
          getOrderCustomer: async (_tenantId: string, orderId: string) =>
            orderCustomers.get(orderId) ?? null,
        },
        audit: { record: async () => undefined },
      } as unknown as Ports,
    } as unknown as ModuleContext;
    registerNotificationRoutes(app, notificationContext);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.query(`delete from platform.notification where tenant_id = $1`, [tenantId]);
    await pool?.query(`delete from platform.app_user where tenant_id = $1`, [tenantId]);
    await pool?.query(`delete from platform.tenant where id = $1`, [tenantId]);
    await pool?.end();
  });

  async function createUser(prefix: string): Promise<UserRow> {
    const suffix = randomUUID().slice(0, 8);
    return service.createUser({
      tenantId,
      username: `${prefix}-${suffix}`,
      email: `${prefix}-${suffix}@example.test`,
      password: PASSWORD,
      roles: ["customer"],
    });
  }

  async function tokenFor(user: UserRow): Promise<string> {
    const session = await service.issueSession({
      id: user.id,
      tenantId: user.tenant_id,
      roles: user.roles,
    });
    return session.token;
  }

  function auth(token: string) {
    return { authorization: `Bearer ${token}` };
  }

  function deliveredEvent(waybillNo: string): AnyDomainEvent {
    return {
      id: randomUUID(),
      name: "shipment.delivered",
      version: 1,
      tenantId,
      occurredAt: new Date().toISOString(),
      payload: {
        waybillNo,
        orderId: randomUUID(),
        customerId: customerA,
      },
    } as AnyDomainEvent;
  }

  function shippedEvent(orderId: string, reference: string, waybillNo: string): AnyDomainEvent {
    return {
      id: randomUUID(),
      name: "order.shipped",
      version: 1,
      tenantId,
      occurredAt: new Date().toISOString(),
      payload: {
        orderId,
        reference,
        shipmentId: randomUUID(),
        waybillNo,
      },
    } as AnyDomainEvent;
  }

  function cancelledEvent(
    orderId: string,
    reference: string,
    reason?: string,
  ): AnyDomainEvent {
    return {
      id: randomUUID(),
      name: "order.cancelled",
      version: 1,
      tenantId,
      occurredAt: new Date().toISOString(),
      payload: {
        orderId,
        reference,
        ...(reason === undefined ? {} : { reason }),
      },
    } as AnyDomainEvent;
  }

  it("creates one notification per active bound customer user and deduplicates retries", async () => {
    const handler = createPlatformEventHandlers(notificationContext)["shipment.delivered"]!;
    const event = deliveredEvent("WB-2026-000001");
    await handler(event, notificationContext);
    await handler(event, notificationContext);

    const { rows } = await pool.query(
      `select user_id, count(*)::int as count
         from platform.notification
        where tenant_id = $1
        group by user_id`,
      [tenantId],
    );
    const counts = new Map(rows.map((row) => [String(row["user_id"]), Number(row["count"])]));
    expect(counts.get(a1.id)).toBe(1);
    expect(counts.get(a2.id)).toBe(1);
    expect(counts.has(b1.id)).toBe(false);
    expect(counts.has(inactive.id)).toBe(false);
    expect(counts.has(unbound.id)).toBe(false);
  });

  it("lists only the current user's notifications", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: auth(a1Token),
    });
    expect(response.statusCode).toBe(200);
    const items = response.json().items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: "shipment.delivered",
      title: "Shipment delivered",
      body: "Waybill WB-2026-000001 has been delivered.",
      readAt: null,
    });

    const otherCustomer = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: auth(b1Token),
    });
    expect(otherCustomer.statusCode).toBe(200);
    expect(otherCustomer.json().items).toEqual([]);
  });

  it("marks one notification read and rejects another user's notification", async () => {
    const a1List = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: auth(a1Token),
    });
    const notificationId = (a1List.json().items as Array<{ id: string }>)[0]!.id;

    const crossUser = await app.inject({
      method: "PATCH",
      url: `/api/v1/notifications/${notificationId}/read`,
      headers: auth(a2Token),
    });
    expect(crossUser.statusCode).toBe(404);

    const read = await app.inject({
      method: "PATCH",
      url: `/api/v1/notifications/${notificationId}/read`,
      headers: auth(a1Token),
    });
    expect(read.statusCode).toBe(200);

    const a1Read = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: auth(a1Token),
    });
    expect((a1Read.json().items as Array<{ readAt: string | null }>)[0]!.readAt).toEqual(
      expect.any(String),
    );

    const a2Read = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: auth(a2Token),
    });
    expect((a2Read.json().items as Array<{ readAt: string | null }>)[0]!.readAt).toBeNull();
  });

  it("marks all current user notifications read", async () => {
    const readAll = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/read-all",
      headers: auth(a2Token),
    });
    expect(readAll.statusCode).toBe(200);
    expect(readAll.json()).toEqual({ ok: true, updated: 1 });

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: auth(a2Token),
    });
    expect((list.json().items as Array<{ readAt: string | null }>)[0]!.readAt).toEqual(
      expect.any(String),
    );

    const again = await app.inject({
      method: "POST",
      url: "/api/v1/notifications/read-all",
      headers: auth(a1Token),
    });
    expect(again.json()).toEqual({ ok: true, updated: 0 });
  });

  it("requires authentication", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/notifications" });
    expect(response.statusCode).toBe(401);
  });

  it("stores per-user preferences and skips disabled in-app notifications", async () => {
    const defaults = await app.inject({
      method: "GET",
      url: "/api/v1/notifications/preferences",
      headers: auth(a1Token),
    });
    expect(defaults.statusCode).toBe(200);
    expect(defaults.json()).toEqual({
      items: [
        { type: "shipment.delivered", in_app: true, email: true },
        { type: "order.shipped", in_app: true, email: true },
        { type: "order.cancelled", in_app: true, email: true },
      ],
    });

    const update = await app.inject({
      method: "PUT",
      url: "/api/v1/notifications/preferences/shipment.delivered",
      headers: auth(a1Token),
      payload: { in_app: false, email: false },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toEqual({
      type: "shipment.delivered",
      in_app: false,
      email: false,
    });

    const otherUser = await app.inject({
      method: "GET",
      url: "/api/v1/notifications/preferences",
      headers: auth(a2Token),
    });
    expect(otherUser.json()).toEqual({
      items: [
        { type: "shipment.delivered", in_app: true, email: true },
        { type: "order.shipped", in_app: true, email: true },
        { type: "order.cancelled", in_app: true, email: true },
      ],
    });

    const handler = createPlatformEventHandlers(notificationContext)["shipment.delivered"]!;
    await handler(deliveredEvent("WB-2026-000002"), notificationContext);

    const counts = await pool.query(
      `select user_id, count(*)::int as count
         from platform.notification
        where tenant_id = $1 and user_id = any($2::uuid[])
        group by user_id`,
      [tenantId, [a1.id, a2.id]],
    );
    const byUser = new Map(
      counts.rows.map((row) => [String(row["user_id"]), Number(row["count"])]),
    );
    expect(byUser.get(a1.id)).toBe(1);
    expect(byUser.get(a2.id)).toBe(2);
  });

  it("notifies the owning customer when an order ships", async () => {
    const orderId = randomUUID();
    orderCustomers.set(orderId, customerA);
    const disabled = await app.inject({
      method: "PUT",
      url: "/api/v1/notifications/preferences/order.shipped",
      headers: auth(a2Token),
      payload: { in_app: false, email: true },
    });
    expect(disabled.statusCode).toBe(200);

    const handler = createPlatformEventHandlers(notificationContext)["order.shipped"]!;
    const event = shippedEvent(orderId, "SO-3001", "WB-3001");
    await handler(event, notificationContext);
    await handler(event, notificationContext);

    const { rows } = await pool.query<{
      user_id: string;
      type: string;
      title: string;
      body: string;
    }>(
      `select user_id, type, title, body
         from platform.notification
        where tenant_id = $1 and type = 'order.shipped'`,
      [tenantId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      user_id: a1.id,
      type: "order.shipped",
      title: "Order shipped",
      body: "Order SO-3001 has shipped on waybill WB-3001.",
    });

    await handler(
      shippedEvent(randomUUID(), "SO-UNKNOWN", "WB-UNKNOWN"),
      notificationContext,
    );
    const afterUnknown = await pool.query(
      `select count(*)::int as count from platform.notification
        where tenant_id = $1 and type = 'order.shipped'`,
      [tenantId],
    );
    expect(afterUnknown.rows[0]!["count"]).toBe(1);
  });

  it("notifies the owning customer when an order is cancelled", async () => {
    const orderA = randomUUID();
    const orderB = randomUUID();
    orderCustomers.set(orderA, customerA);
    orderCustomers.set(orderB, customerB);
    const handler = createPlatformEventHandlers(notificationContext)["order.cancelled"]!;

    const withReason = cancelledEvent(orderA, "SO-4001", "Damaged goods");
    await handler(withReason, notificationContext);
    await handler(withReason, notificationContext);
    await handler(cancelledEvent(orderB, "SO-4002"), notificationContext);

    const { rows } = await pool.query<{
      user_id: string;
      title: string;
      body: string;
    }>(
      `select user_id, title, body
         from platform.notification
        where tenant_id = $1 and type = 'order.cancelled'
        order by body`,
      [tenantId],
    );
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.body)).toEqual([
      "Order SO-4001 was cancelled: Damaged goods.",
      "Order SO-4001 was cancelled: Damaged goods.",
      "Order SO-4002 was cancelled.",
    ]);
    expect(rows.filter((row) => row.user_id === a1.id)).toHaveLength(1);
    expect(rows.filter((row) => row.user_id === a2.id)).toHaveLength(1);
    expect(rows.filter((row) => row.user_id === b1.id)).toHaveLength(1);
    expect(rows.find((row) => row.user_id === b1.id)!.title).toBe("Order cancelled");

    await handler(
      cancelledEvent(randomUUID(), "SO-UNKNOWN"),
      notificationContext,
    );
    const afterUnknown = await pool.query(
      `select count(*)::int as count from platform.notification
        where tenant_id = $1 and type = 'order.cancelled'`,
      [tenantId],
    );
    expect(afterUnknown.rows[0]!["count"]).toBe(3);
  });
});
