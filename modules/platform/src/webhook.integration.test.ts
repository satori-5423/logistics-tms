import { randomUUID } from "node:crypto";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AppConfig, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerWebhookRoutes, type WebhookDispatchOptions } from "./webhook-routes.ts";
import type { WebhookTransport, WebhookTransportInput } from "./webhook-transport.ts";
import { WEBHOOK_EVENT_HEADER, WEBHOOK_SIGNATURE_HEADER, webhookSignature } from "./webhook.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";
const RECEIVER_SECRET = "receiver-secret-0123456789";

interface ReceivedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

describeWithDb("tenant webhooks", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "webhook-test-secret-0123456789abcdef",
    defaultTenantId: tenantA,
    defaultTenantSlug: "webhook",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let receiver: Server;
  let receiverUrl: string;
  let receiverPort: number;
  let dispatchOptions: WebhookDispatchOptions;
  let localTransport: WebhookTransport;
  let adminA: UserRow;
  let staffA: UserRow;
  let adminB: UserRow;
  let adminAToken: string;
  let staffAToken: string;
  let adminBToken: string;
  let received: ReceivedRequest[];
  let nextStatus: number;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    for (const [tenantId, slug] of [
      [tenantA, "webhook-a"],
      [tenantB, "webhook-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Webhook ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    adminAToken = await tokenFor(adminA);
    staffAToken = await tokenFor(staffA);
    adminBToken = await tokenFor(adminB);

    receiver = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        received.push({
          method: request.method ?? "",
          url: request.url ?? "",
          headers: request.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
        response.statusCode = nextStatus;
        response.end("ok");
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
    const address = receiver.address() as AddressInfo;
    receiverPort = address.port;
    receiverUrl = "http://hooks.example.test/hook";
    localTransport = (input) =>
      new Promise((resolve) => {
        const request = httpRequest(
          {
            hostname: "127.0.0.1",
            port: receiverPort,
            path: `${input.url.pathname}${input.url.search}`,
            method: "POST",
            headers: input.headers,
          },
          (response) => {
            response.resume();
            const status = response.statusCode ?? 0;
            resolve(
              status >= 200 && status < 300
                ? { ok: true, status }
                : { ok: false, status, error: `HTTP ${status}` },
            );
          },
        );
        request.on("error", (error) => resolve({ ok: false, error: error.message }));
        request.end(input.body);
      });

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
    const ctx = {
      db: pool,
      config,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      ports: {
        mdm: { getCustomer: async () => null },
        audit: { record: async () => undefined },
      } as unknown as Ports,
    } as unknown as ModuleContext;
    registerWebhookRoutes(app, ctx, {
      resolve: (hostname) =>
        dispatchOptions.resolve
          ? dispatchOptions.resolve(hostname)
          : Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
      transport: (input) =>
        dispatchOptions.transport ? dispatchOptions.transport(input) : localTransport(input),
    });
    await app.ready();
  });

  beforeEach(() => {
    received = [];
    nextStatus = 200;
    dispatchOptions = {};
  });

  afterEach(async () => {
    await pool.query(`delete from platform.outbox where tenant_id = any($1::uuid[])`, [
      [tenantA, tenantB],
    ]);
    await pool.query(
      `delete from platform.webhook_subscription where tenant_id = any($1::uuid[])`,
      [[tenantA, tenantB]],
    );
    await pool.query(`delete from platform.audit_log where tenant_id = any($1::uuid[])`, [
      [tenantA, tenantB],
    ]);
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve, reject) =>
      receiver.close((error) => (error ? reject(error) : resolve())),
    );
    for (const tenantId of [tenantA, tenantB]) {
      await pool?.query(`delete from platform.outbox where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.audit_log where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.app_user where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.tenant where id = $1`, [tenantId]);
    }
    await pool?.end();
  });

  async function createUser(
    tenantId: string,
    prefix: string,
    roles: Array<"admin" | "staff">,
  ): Promise<UserRow> {
    const suffix = randomUUID().slice(0, 8);
    return service.createUser({
      tenantId,
      username: `${prefix}-${suffix}`,
      email: `${prefix}-${suffix}@example.test`,
      password: PASSWORD,
      roles,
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

  async function createSubscription(
    token: string,
    input: { events: string[]; url?: string; secret?: string; active?: boolean },
  ): Promise<{ id: string; url: string; events: string[]; secret: string }> {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/platform/webhooks",
      headers: auth(token),
      payload: {
        url: input.url ?? receiverUrl,
        events: input.events,
        secret: input.secret ?? RECEIVER_SECRET,
        ...(input.active === undefined ? {} : { active: input.active }),
      },
    });
    expect(response.statusCode).toBe(201);
    return response.json();
  }

  async function insertEvent(
    tenantId: string,
    name: string,
    payload: Record<string, unknown>,
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into platform.outbox
         (id, tenant_id, name, version, payload, occurred_at)
       values ($1, $2, $3, 1, $4::jsonb, now() + interval '1 second')`,
      [id, tenantId, name, JSON.stringify(payload)],
    );
    return id;
  }

  async function dispatch(token: string) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/platform/webhooks/dispatch-due",
      headers: auth(token),
    });
    expect(response.statusCode).toBe(200);
    return response.json() as {
      created: number;
      attempted: number;
      delivered: number;
      failed: number;
      exhausted: number;
    };
  }

  it("creates, lists, updates and deletes subscriptions without leaking secrets", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/platform/webhooks" });
    expect(anonymous.statusCode).toBe(401);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/platform/webhooks",
      headers: auth(staffAToken),
    });
    expect(staff.statusCode).toBe(403);

    const invalidScheme = await app.inject({
      method: "POST",
      url: "/api/v1/platform/webhooks",
      headers: auth(adminAToken),
      payload: { url: "ftp://example.test/hook", events: ["order.created"] },
    });
    expect(invalidScheme.statusCode).toBe(400);

    const emptyEvents = await app.inject({
      method: "POST",
      url: "/api/v1/platform/webhooks",
      headers: auth(adminAToken),
      payload: { url: receiverUrl, events: [] },
    });
    expect(emptyEvents.statusCode).toBe(400);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/platform/webhooks",
      headers: auth(adminAToken),
      payload: { url: receiverUrl, events: ["order.created"], secret: RECEIVER_SECRET },
    });
    expect(created.statusCode).toBe(201);
    const subscription = created.json() as {
      id: string;
      url: string;
      events: string[];
      active: boolean;
      secret: string;
    };
    expect(subscription).toMatchObject({
      url: receiverUrl,
      events: ["order.created"],
      active: true,
      secret: RECEIVER_SECRET,
    });

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/platform/webhooks",
      headers: auth(adminAToken),
    });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: Array<Record<string, unknown>> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).not.toHaveProperty("secret");
    expect(JSON.stringify(list.json())).not.toContain(RECEIVER_SECRET);

    const emptyUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/webhooks/${subscription.id}`,
      headers: auth(adminAToken),
      payload: {},
    });
    expect(emptyUpdate.statusCode).toBe(400);

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/webhooks/${subscription.id}`,
      headers: auth(adminAToken),
      payload: { active: false, events: ["order.shipped", "order.shipped"] },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      id: subscription.id,
      active: false,
      events: ["order.shipped"],
    });
    expect(updated.json()).not.toHaveProperty("secret");

    const missingUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/platform/webhooks/${randomUUID()}`,
      headers: auth(adminAToken),
      payload: { active: true },
    });
    expect(missingUpdate.statusCode).toBe(404);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/webhooks/${subscription.id}`,
      headers: auth(adminAToken),
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const listedAfterDelete = await app.inject({
      method: "GET",
      url: "/api/v1/platform/webhooks",
      headers: auth(adminAToken),
    });
    expect((listedAfterDelete.json() as { items: unknown[] }).items).toHaveLength(0);

    const deletedAgain = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/webhooks/${subscription.id}`,
      headers: auth(adminAToken),
    });
    expect(deletedAgain.statusCode).toBe(404);
  });

  it("delivers a signed event and records the delivery log", async () => {
    const subscription = await createSubscription(adminAToken, { events: ["order.created"] });
    const eventId = await insertEvent(tenantA, "order.created", {
      orderId: randomUUID(),
      reference: "SO-1001",
      customerId: randomUUID(),
      warehouseId: randomUUID(),
      lineCount: 2,
    });

    const report = await dispatch(adminAToken);
    expect(report).toMatchObject({ created: 1, attempted: 1, delivered: 1, failed: 0, exhausted: 0 });

    expect(received).toHaveLength(1);
    const request = received[0]!;
    expect(request.method).toBe("POST");
    expect(request.url).toBe("/hook");
    expect(request.headers[WEBHOOK_SIGNATURE_HEADER]).toBe(
      webhookSignature(RECEIVER_SECRET, request.body),
    );
    expect(request.headers[WEBHOOK_EVENT_HEADER]).toBe("order.created");

    const body = JSON.parse(request.body) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: eventId,
      name: "order.created",
      version: 1,
      tenantId: tenantA,
      payload: { reference: "SO-1001", lineCount: 2 },
    });

    const log = await app.inject({
      method: "GET",
      url: `/api/v1/platform/webhooks/${subscription.id}/deliveries`,
      headers: auth(adminAToken),
    });
    expect(log.statusCode).toBe(200);
    const items = (log.json() as { items: Array<Record<string, unknown>> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      eventId,
      eventName: "order.created",
      status: "delivered",
      attempts: 1,
      lastError: null,
    });
    expect(typeof items[0]!["deliveredAt"]).toBe("string");
    expect(JSON.stringify(log.json())).not.toContain(RECEIVER_SECRET);
    expect(JSON.stringify(log.json())).not.toContain("secret");

    expect(await dispatch(adminAToken)).toMatchObject({ created: 0, attempted: 0 });
    expect(received).toHaveLength(1);
  });

  it("retries failures with exponential backoff and records success", async () => {
    const subscription = await createSubscription(adminAToken, { events: ["order.shipped"] });
    await insertEvent(tenantA, "order.shipped", {
      orderId: randomUUID(),
      reference: "SO-2002",
      shipmentId: randomUUID(),
      waybillNo: "WB-2002",
    });

    nextStatus = 500;
    const first = await dispatch(adminAToken);
    expect(first).toMatchObject({ created: 1, attempted: 1, delivered: 0, failed: 1, exhausted: 0 });
    expect(received).toHaveLength(1);

    const afterFailure = await pool.query<{
      status: string;
      attempts: number;
      last_error: string | null;
      next_attempt_at: Date;
    }>(
      `select status, attempts, last_error, next_attempt_at
         from platform.webhook_delivery
        where subscription_id = $1`,
      [subscription.id],
    );
    const pending = afterFailure.rows[0]!;
    expect(pending.status).toBe("pending");
    expect(pending.attempts).toBe(1);
    expect(pending.last_error).toBe("HTTP 500");
    const delayMs = pending.next_attempt_at.getTime() - Date.now();
    expect(delayMs).toBeGreaterThan(30_000);
    expect(delayMs).toBeLessThanOrEqual(120_000);

    expect(await dispatch(adminAToken)).toMatchObject({ created: 0, attempted: 0 });
    expect(received).toHaveLength(1);

    await pool.query(
      `update platform.webhook_delivery
          set next_attempt_at = now() - interval '1 second'
        where subscription_id = $1`,
      [subscription.id],
    );
    nextStatus = 200;
    const second = await dispatch(adminAToken);
    expect(second).toMatchObject({ attempted: 1, delivered: 1, failed: 0 });
    expect(received).toHaveLength(2);

    const afterSuccess = await pool.query<{
      status: string;
      attempts: number;
      last_error: string | null;
      delivered_at: Date | null;
    }>(
      `select status, attempts, last_error, delivered_at
         from platform.webhook_delivery
        where subscription_id = $1`,
      [subscription.id],
    );
    expect(afterSuccess.rows[0]).toMatchObject({
      status: "delivered",
      attempts: 2,
      last_error: null,
    });
    expect(afterSuccess.rows[0]!.delivered_at).not.toBeNull();
  });

  it("stops retrying after the maximum number of attempts", async () => {
    const subscription = await createSubscription(adminAToken, { events: ["tracking.updated"] });
    await insertEvent(tenantA, "tracking.updated", {
      waybillNo: "WB-3003",
      status: "in_transit",
      occurredAt: new Date().toISOString(),
    });

    nextStatus = 503;
    expect(await dispatch(adminAToken)).toMatchObject({
      attempted: 1,
      failed: 1,
      exhausted: 0,
    });
    await pool.query(
      `update platform.webhook_delivery
          set attempts = 7, next_attempt_at = now() - interval '1 second'
        where subscription_id = $1`,
      [subscription.id],
    );

    const report = await dispatch(adminAToken);
    expect(report).toMatchObject({ attempted: 1, failed: 1, exhausted: 1 });

    const row = await pool.query<{ status: string; attempts: number; last_error: string }>(
      `select status, attempts, last_error from platform.webhook_delivery where subscription_id = $1`,
      [subscription.id],
    );
    expect(row.rows[0]).toMatchObject({ status: "failed", attempts: 8, last_error: "HTTP 503" });

    await pool.query(
      `update platform.webhook_delivery set next_attempt_at = now() - interval '1 second'
        where subscription_id = $1`,
      [subscription.id],
    );
    expect(await dispatch(adminAToken)).toMatchObject({ attempted: 0 });
  });

  it("keeps subscriptions and deliveries isolated per tenant", async () => {
    const subscriptionA = await createSubscription(adminAToken, { events: ["order.created"] });
    const subscriptionB = await createSubscription(adminBToken, { events: ["order.created"] });
    const eventA = await insertEvent(tenantA, "order.created", {
      orderId: randomUUID(),
      reference: "SO-A",
      customerId: randomUUID(),
      warehouseId: randomUUID(),
      lineCount: 1,
    });
    const eventB = await insertEvent(tenantB, "order.created", {
      orderId: randomUUID(),
      reference: "SO-B",
      customerId: randomUUID(),
      warehouseId: randomUUID(),
      lineCount: 1,
    });
    await insertEvent(tenantA, "order.cancelled", {
      orderId: randomUUID(),
      reference: "SO-C",
      reason: "test",
    });

    expect(await dispatch(adminAToken)).toMatchObject({ created: 1, attempted: 1, delivered: 1 });
    expect(received).toHaveLength(1);
    expect(JSON.parse(received[0]!.body)).toMatchObject({ id: eventA, tenantId: tenantA });

    const listB = await app.inject({
      method: "GET",
      url: "/api/v1/platform/webhooks",
      headers: auth(adminBToken),
    });
    expect((listB.json() as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual([
      subscriptionB.id,
    ]);

    const deliveriesB = await app.inject({
      method: "GET",
      url: `/api/v1/platform/webhooks/${subscriptionB.id}/deliveries`,
      headers: auth(adminBToken),
    });
    expect((deliveriesB.json() as { items: unknown[] }).items).toHaveLength(0);

    for (const request of [
      { method: "GET", url: `/api/v1/platform/webhooks/${subscriptionB.id}/deliveries` },
      { method: "PATCH", url: `/api/v1/platform/webhooks/${subscriptionB.id}`, payload: { active: false } },
      { method: "DELETE", url: `/api/v1/platform/webhooks/${subscriptionB.id}` },
    ] as const) {
      const response = await app.inject({
        ...request,
        headers: auth(adminAToken),
      });
      expect(response.statusCode).toBe(404);
    }

    expect(await dispatch(adminBToken)).toMatchObject({ created: 1, delivered: 1 });
    expect(received).toHaveLength(2);
    expect(JSON.parse(received[1]!.body)).toMatchObject({ id: eventB, tenantId: tenantB });

    const deliveriesA = await app.inject({
      method: "GET",
      url: `/api/v1/platform/webhooks/${subscriptionA.id}/deliveries`,
      headers: auth(adminAToken),
    });
    const itemsA = (deliveriesA.json() as { items: Array<{ eventId: string }> }).items;
    expect(itemsA.map((item) => item.eventId)).toEqual([eventA]);
  });

  it("rejects loopback, private, link-local, multicast and IPv6 literal targets", async () => {
    const urls = [
      "http://127.0.0.1:18082/hook",
      "http://10.0.0.1/hook",
      "http://172.16.0.1/hook",
      "http://192.168.1.1/hook",
      "http://169.254.169.254/latest/meta-data",
      "http://224.0.0.1/hook",
      "http://[::1]/hook",
      "http://[fd00::1]/hook",
    ];
    for (const url of urls) {
      await createSubscription(adminAToken, { url, events: ["order.created"] });
    }

    let transportCalls = 0;
    dispatchOptions = {
      transport: async () => {
        transportCalls += 1;
        return { ok: true };
      },
    };
    await insertEvent(tenantA, "order.created", {
      orderId: randomUUID(),
      reference: "SO-SSRF",
      customerId: randomUUID(),
      warehouseId: randomUUID(),
      lineCount: 1,
    });

    const report = await dispatch(adminAToken);
    expect(report).toMatchObject({
      created: urls.length,
      attempted: urls.length,
      delivered: 0,
      failed: urls.length,
    });
    expect(transportCalls).toBe(0);
    expect(received).toHaveLength(0);

    const { rows } = await pool.query<{ url: string; status: string; last_error: string }>(
      `select s.url, d.status, d.last_error
         from platform.webhook_delivery d
         join platform.webhook_subscription s on s.id = d.subscription_id
        order by s.url`,
    );
    expect(rows).toHaveLength(urls.length);
    for (const row of rows) {
      expect(row.status).toBe("pending");
      expect(row.last_error).toMatch(/blocked webhook address/);
    }
  });

  it("rejects hostnames that resolve to private addresses", async () => {
    let transportCalls = 0;
    dispatchOptions = {
      resolve: async () => [{ address: "10.0.0.7", family: 4 }],
      transport: async () => {
        transportCalls += 1;
        return { ok: true };
      },
    };
    const subscription = await createSubscription(adminAToken, {
      url: "http://internal.example.test/hook",
      events: ["order.created"],
    });
    await insertEvent(tenantA, "order.created", {
      orderId: randomUUID(),
      reference: "SO-INTERNAL",
      customerId: randomUUID(),
      warehouseId: randomUUID(),
      lineCount: 1,
    });

    const report = await dispatch(adminAToken);
    expect(report).toMatchObject({ created: 1, attempted: 1, delivered: 0, failed: 1 });
    expect(transportCalls).toBe(0);
    expect(received).toHaveLength(0);

    const { rows } = await pool.query<{ last_error: string }>(
      `select last_error from platform.webhook_delivery where subscription_id = $1`,
      [subscription.id],
    );
    expect(rows[0]!.last_error).toMatch(/blocked webhook address: 10\.0\.0\.7/);
  });

  it("delivers to a public hostname resolved by the configured resolver", async () => {
    const sent: WebhookTransportInput[] = [];
    dispatchOptions = {
      resolve: async () => [{ address: "93.184.216.34", family: 4 }],
      transport: async (input) => {
        sent.push(input);
        return { ok: true, status: 204 };
      },
    };
    const subscription = await createSubscription(adminAToken, {
      url: "https://hooks.example.test/hook",
      events: ["order.shipped"],
    });
    const eventId = await insertEvent(tenantA, "order.shipped", {
      orderId: randomUUID(),
      reference: "SO-PUBLIC",
      shipmentId: randomUUID(),
      waybillNo: "WB-PUBLIC",
    });

    const report = await dispatch(adminAToken);
    expect(report).toMatchObject({ created: 1, attempted: 1, delivered: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    const request = sent[0]!;
    expect(request.url.toString()).toBe("https://hooks.example.test/hook");
    expect(request.headers[WEBHOOK_SIGNATURE_HEADER]).toBe(
      webhookSignature(RECEIVER_SECRET, request.body),
    );
    expect(JSON.parse(request.body)).toMatchObject({ id: eventId, tenantId: tenantA });

    const { rows } = await pool.query<{ status: string; delivered_at: Date | null }>(
      `select status, delivered_at from platform.webhook_delivery where subscription_id = $1`,
      [subscription.id],
    );
    expect(rows[0]!.status).toBe("delivered");
    expect(rows[0]!.delivered_at).not.toBeNull();
  });
});
