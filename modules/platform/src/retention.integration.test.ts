import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";
import { AuditService } from "./ports.ts";
import { registerRetentionRoutes } from "./retention-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import {
  authHeader as auth,
  cleanupPlatformTenants,
  createTestApp,
  createTestConfig,
  createTestContext,
  createTestPool,
  describeWithDb,
  issueTestToken,
  preparePlatformDatabase,
} from "./test-support.ts";

const PASSWORD = "Secret#2026";
const POLICY_ENTITIES = [
  "audit_logs",
  "notifications",
  "outbox",
  "dispatch_messages",
  "support_tickets",
  "webhook_deliveries",
] as const;

describeWithDb("platform retention", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = createTestConfig({
    defaultTenantId: tenantA,
    defaultTenantSlug: "retention",
  });

  const ids = {
    auditOldA: randomUUID(),
    auditNewA: randomUUID(),
    auditOldB: randomUUID(),
    notificationOldA: randomUUID(),
    notificationNewA: randomUUID(),
    notificationOldB: randomUUID(),
    outboxOldProcessedA: randomUUID(),
    outboxOldPendingA: randomUUID(),
    outboxNewProcessedA: randomUUID(),
    outboxOldProcessedB: randomUUID(),
    messageOldA: randomUUID(),
    messageNewA: randomUUID(),
    messageOldB: randomUUID(),
    ticketOldA: randomUUID(),
    ticketOldClosedA: randomUUID(),
    ticketNewA: randomUUID(),
    ticketOldB: randomUUID(),
    ticketMessageOldA: randomUUID(),
    ticketMessageOldClosedA: randomUUID(),
    subscriptionA: randomUUID(),
    subscriptionB: randomUUID(),
    hookEventOldA: randomUUID(),
    hookEventNewA: randomUUID(),
    hookEventOldB: randomUUID(),
    deliveryOldA: randomUUID(),
    deliveryNewA: randomUUID(),
    deliveryOldB: randomUUID(),
  };

  let pool: ReturnType<typeof createTestPool>;
  let service: PlatformService;
  let app: ReturnType<typeof createTestApp>;
  let adminA: UserRow;
  let staffA: UserRow;
  let adminB: UserRow;
  let adminAToken: string;
  let staffAToken: string;
  let adminBToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    for (const [tenantId, slug] of [
      [tenantA, "retention-a"],
      [tenantB, "retention-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Retention ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    adminAToken = await issueTestToken(service, adminA);
    staffAToken = await issueTestToken(service, staffA);
    adminBToken = await issueTestToken(service, adminB);

    const old = "now() - interval '10 days'";
    await pool.query(
      `insert into platform.audit_log
         (id, tenant_id, actor_user_id, action, entity, entity_id, data, created_at)
       values
         ($1, $3, $4, 'old.audit.a', 'thing', '1', '{}'::jsonb, ${old}),
         ($2, $3, $4, 'new.audit.a', 'thing', '2', '{}'::jsonb, now()),
         ($5, $6, $7, 'old.audit.b', 'thing', '3', '{}'::jsonb, ${old})`,
      [
        ids.auditOldA,
        ids.auditNewA,
        tenantA,
        adminA.id,
        ids.auditOldB,
        tenantB,
        adminB.id,
      ],
    );
    await pool.query(
      `insert into platform.notification
         (id, tenant_id, user_id, type, title, body, created_at)
       values
         ($1, $3, $4, 'retention.test', 'old', 'old notification a', ${old}),
         ($2, $3, $4, 'retention.test', 'new', 'new notification a', now()),
         ($5, $6, $7, 'retention.test', 'old', 'old notification b', ${old})`,
      [
        ids.notificationOldA,
        ids.notificationNewA,
        tenantA,
        adminA.id,
        ids.notificationOldB,
        tenantB,
        adminB.id,
      ],
    );
    await pool.query(
      `insert into platform.outbox
         (id, tenant_id, name, version, payload, occurred_at, processed_at)
       values
         ($1, $3, 'retention.old', 1, '{}'::jsonb, ${old}, now()),
         ($2, $3, 'retention.pending', 1, '{}'::jsonb, ${old}, null),
         ($4, $3, 'retention.new', 1, '{}'::jsonb, now(), now()),
         ($5, $6, 'retention.old.b', 1, '{}'::jsonb, ${old}, now()),
         ($7, $3, 'hook.old.a', 1, '{}'::jsonb, now(), now()),
         ($8, $3, 'hook.new.a', 1, '{}'::jsonb, now(), now()),
         ($9, $6, 'hook.old.b', 1, '{}'::jsonb, now(), now())`,
      [
        ids.outboxOldProcessedA,
        ids.outboxOldPendingA,
        tenantA,
        ids.outboxNewProcessedA,
        ids.outboxOldProcessedB,
        tenantB,
        ids.hookEventOldA,
        ids.hookEventNewA,
        ids.hookEventOldB,
      ],
    );
    await pool.query(
      `insert into platform.dispatch_message
         (id, tenant_id, waybill_no, sender_user_id, from_driver, body, created_at)
       values
         ($1, $3, 'WB-OLD-A', $4, false, 'old message a', ${old}),
         ($2, $3, 'WB-NEW-A', $4, false, 'new message a', now()),
         ($5, $6, 'WB-OLD-B', $7, false, 'old message b', ${old})`,
      [
        ids.messageOldA,
        ids.messageNewA,
        tenantA,
        adminA.id,
        ids.messageOldB,
        tenantB,
        adminB.id,
      ],
    );
    await pool.query(
      `insert into platform.support_ticket
         (id, tenant_id, customer_id, subject, status, created_by, created_at, updated_at)
       values
         ($1, $4, $5, 'old ticket a', 'OPEN', $6, ${old}, ${old}),
         ($2, $4, $5, 'new ticket a', 'OPEN', $6, now(), now()),
         ($3, $7, $8, 'old ticket b', 'OPEN', $9, ${old}, ${old}),
         ($10, $4, $5, 'old closed ticket a', 'CLOSED', $6, ${old}, ${old})`,
      [
        ids.ticketOldA,
        ids.ticketNewA,
        ids.ticketOldB,
        tenantA,
        randomUUID(),
        adminA.id,
        tenantB,
        randomUUID(),
        adminB.id,
        ids.ticketOldClosedA,
      ],
    );
    await pool.query(
      `insert into platform.support_ticket_message
         (id, tenant_id, ticket_id, sender_user_id, from_customer, body)
       values
         ($1, $2, $3, $4, false, 'old ticket message'),
         ($5, $2, $6, $4, false, 'old closed ticket message')`,
      [
        ids.ticketMessageOldA,
        tenantA,
        ids.ticketOldA,
        adminA.id,
        ids.ticketMessageOldClosedA,
        ids.ticketOldClosedA,
      ],
    );
    await pool.query(
      `insert into platform.webhook_subscription
         (id, tenant_id, url, secret, events, active)
       values
         ($1, $3, 'http://hooks.example.test/a', 'secret-a-0123456789', '{order.created}', true),
         ($2, $4, 'http://hooks.example.test/b', 'secret-b-0123456789', '{order.created}', true)`,
      [ids.subscriptionA, ids.subscriptionB, tenantA, tenantB],
    );
    await pool.query(
      `insert into platform.webhook_delivery
         (id, subscription_id, event_id, event_name, payload, status, created_at)
       values
         ($1, $4, $5, 'order.created', '{}'::jsonb, 'delivered', ${old}),
         ($2, $4, $6, 'order.created', '{}'::jsonb, 'delivered', now()),
         ($3, $7, $8, 'order.created', '{}'::jsonb, 'delivered', ${old})`,
      [
        ids.deliveryOldA,
        ids.deliveryNewA,
        ids.deliveryOldB,
        ids.subscriptionA,
        ids.hookEventOldA,
        ids.hookEventNewA,
        ids.subscriptionB,
        ids.hookEventOldB,
      ],
    );

    app = createTestApp({ service });
    const ctx = createTestContext({
      db: pool,
      config,
      ports: { audit: new AuditService(pool) },
    });
    registerRetentionRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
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

  async function setPolicy(token: string, entity: string, retainDays: number) {
    const response = await app.inject({
      method: "PUT",
      url: `/api/v1/platform/retention-policies/${entity}`,
      headers: auth(token),
      payload: { retainDays },
    });
    expect(response.statusCode).toBe(200);
    return response.json() as { entity: string; retainDays: number; updatedAt: string };
  }

  it("manages tenant policies and enforces platform admin access", async () => {
    const anonymous = await app.inject({
      method: "GET",
      url: "/api/v1/platform/retention-policies",
    });
    expect(anonymous.statusCode).toBe(401);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/platform/retention-policies",
      headers: auth(staffAToken),
    });
    expect(staff.statusCode).toBe(403);

    const initial = await app.inject({
      method: "GET",
      url: "/api/v1/platform/retention-policies",
      headers: auth(adminAToken),
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({ items: [] });

    const updated = await setPolicy(adminAToken, "audit_logs", 30);
    expect(updated).toMatchObject({ entity: "audit_logs", retainDays: 30 });

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/platform/retention-policies",
      headers: auth(adminAToken),
    });
    expect((list.json() as { items: Array<{ entity: string; retainDays: number }> }).items).toEqual([
      expect.objectContaining({ entity: "audit_logs", retainDays: 30 }),
    ]);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/platform/retention-policies",
          headers: auth(adminBToken),
        })
      ).json(),
    ).toEqual({ items: [] });

    for (const [entity, payload] of [
      ["users", { retainDays: 30 }],
      ["audit_logs", { retainDays: 0 }],
      ["audit_logs", { retainDays: 36501 }],
      ["audit_logs", { retainDays: "30" }],
    ] as const) {
      const response = await app.inject({
        method: "PUT",
        url: `/api/v1/platform/retention-policies/${entity}`,
        headers: auth(adminAToken),
        payload,
      });
      expect(response.statusCode).toBe(400);
    }

    for (const request of [
      { method: "GET", url: "/api/v1/platform/retention-policies" },
      { method: "PUT", url: "/api/v1/platform/retention-policies/audit_logs", payload: { retainDays: 7 } },
      { method: "GET", url: "/api/v1/platform/retention/report" },
      { method: "POST", url: "/api/v1/platform/retention/run" },
    ] as const) {
      expect((await app.inject(request)).statusCode).toBe(401);
      expect(
        (await app.inject({ ...request, headers: auth(staffAToken) })).statusCode,
      ).toBe(403);
    }

    const audit = await pool.query(
      `select action from platform.audit_log
        where tenant_id = $1 and action = 'retention_policy.update' and entity_id = 'audit_logs'`,
      [tenantA],
    );
    expect((audit.rowCount ?? 0)).toBeGreaterThan(0);
  });

  it("reports expired rows without deleting them and keeps tenants separate", async () => {
    for (const entity of POLICY_ENTITIES) {
      await setPolicy(adminAToken, entity, 7);
    }

    const report = await app.inject({
      method: "GET",
      url: "/api/v1/platform/retention/report",
      headers: auth(adminAToken),
    });
    expect(report.statusCode).toBe(200);
    const body = report.json() as {
      generatedAt: string;
      items: Array<{ entity: string; retainDays: number; cutoff: string; count: number }>;
      total: number;
    };
    expect(Number.isFinite(new Date(body.generatedAt).getTime())).toBe(true);
    const counts = Object.fromEntries(body.items.map((item) => [item.entity, item.count]));
    expect(counts).toEqual({
      audit_logs: 1,
      notifications: 1,
      outbox: 1,
      dispatch_messages: 1,
      support_tickets: 1,
      webhook_deliveries: 1,
    });
    expect(body.total).toBe(6);
    const first = body.items[0]!;
    const cutoffDelta = Date.now() - new Date(first.cutoff).getTime();
    expect(cutoffDelta).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(cutoffDelta).toBeLessThan(8 * 24 * 60 * 60 * 1000);

    const oldStillThere = await pool.query(
      `select 1 from platform.audit_log where id = $1`,
      [ids.auditOldA],
    );
    expect(oldStillThere.rowCount).toBe(1);

    const tenantBReport = await app.inject({
      method: "GET",
      url: "/api/v1/platform/retention/report",
      headers: auth(adminBToken),
    });
    expect(tenantBReport.statusCode).toBe(200);
    expect(tenantBReport.json()).toMatchObject({ items: [], total: 0 });
  });

  it("defaults run to dry-run without deleting and audits the dry-run statistics", async () => {
    for (const entity of POLICY_ENTITIES) {
      await setPolicy(adminAToken, entity, 7);
    }

    const run = await app.inject({
      method: "POST",
      url: "/api/v1/platform/retention/run",
      headers: auth(adminAToken),
    });
    expect(run.statusCode).toBe(200);
    const body = run.json() as {
      dryRun: boolean;
      generatedAt: string;
      items: Array<{ entity: string; retainDays: number; cutoff: string; count: number }>;
      total: number;
    };
    expect(body.dryRun).toBe(true);
    expect(Number.isFinite(new Date(body.generatedAt).getTime())).toBe(true);
    expect(body.total).toBe(6);
    expect(Object.fromEntries(body.items.map((item) => [item.entity, item.count]))).toEqual({
      audit_logs: 1,
      notifications: 1,
      outbox: 1,
      dispatch_messages: 1,
      support_tickets: 1,
      webhook_deliveries: 1,
    });
    expect(
      (await pool.query(`select 1 from platform.audit_log where id = $1`, [ids.auditOldA])).rowCount,
    ).toBe(1);
    expect(
      (
        await pool.query(`select 1 from platform.support_ticket where id = $1`, [
          ids.ticketOldClosedA,
        ])
      ).rowCount,
    ).toBe(1);

    const explicitDryRun = await app.inject({
      method: "POST",
      url: "/api/v1/platform/retention/run",
      headers: auth(adminAToken),
      payload: { dryRun: true },
    });
    expect(explicitDryRun.statusCode).toBe(200);
    expect((explicitDryRun.json() as { dryRun: boolean }).dryRun).toBe(true);

    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/platform/retention/run",
      headers: auth(adminAToken),
      payload: { dryRun: "yes" },
    });
    expect(invalid.statusCode).toBe(400);

    const audit = await pool.query<{ action: string; entity_id: string; data: Record<string, unknown> }>(
      `select action, entity_id, data
         from platform.audit_log
        where tenant_id = $1 and action = 'retention.run'
          and data->>'dryRun' = 'true' and data->>'total' = '6'`,
      [tenantA],
    );
    expect((audit.rowCount ?? 0)).toBeGreaterThan(0);
    expect(audit.rows[0]).toMatchObject({ action: "retention.run", entity_id: tenantA });
    expect((audit.rows[0]!.data as { counts: Record<string, number> }).counts).toMatchObject({
      audit_logs: 1,
      support_tickets: 1,
    });
  });

  it("deletes expired resolved/closed rows only on dryRun false and writes audit", async () => {
    for (const entity of POLICY_ENTITIES) {
      await setPolicy(adminAToken, entity, 7);
    }

    const run = await app.inject({
      method: "POST",
      url: "/api/v1/platform/retention/run",
      headers: auth(adminAToken),
      payload: { dryRun: false },
    });
    expect(run.statusCode).toBe(200);
    const body = run.json() as {
      dryRun: boolean;
      generatedAt: string;
      items: Array<{ entity: string; deleted: number }>;
      totalDeleted: number;
    };
    expect(body.dryRun).toBe(false);
    expect(Number.isFinite(new Date(body.generatedAt).getTime())).toBe(true);
    expect(body.totalDeleted).toBe(6);
    expect(Object.fromEntries(body.items.map((item) => [item.entity, item.deleted]))).toEqual({
      audit_logs: 1,
      notifications: 1,
      outbox: 1,
      dispatch_messages: 1,
      support_tickets: 1,
      webhook_deliveries: 1,
    });

    const checks: Array<[string, string, number]> = [
      ["platform.audit_log", ids.auditOldA, 0],
      ["platform.audit_log", ids.auditNewA, 1],
      ["platform.audit_log", ids.auditOldB, 1],
      ["platform.notification", ids.notificationOldA, 0],
      ["platform.notification", ids.notificationNewA, 1],
      ["platform.notification", ids.notificationOldB, 1],
      ["platform.outbox", ids.outboxOldProcessedA, 0],
      ["platform.outbox", ids.outboxOldPendingA, 1],
      ["platform.outbox", ids.outboxNewProcessedA, 1],
      ["platform.outbox", ids.outboxOldProcessedB, 1],
      ["platform.dispatch_message", ids.messageOldA, 0],
      ["platform.dispatch_message", ids.messageNewA, 1],
      ["platform.dispatch_message", ids.messageOldB, 1],
      ["platform.support_ticket", ids.ticketOldA, 1],
      ["platform.support_ticket", ids.ticketOldClosedA, 0],
      ["platform.support_ticket", ids.ticketNewA, 1],
      ["platform.support_ticket", ids.ticketOldB, 1],
      ["platform.support_ticket_message", ids.ticketMessageOldA, 1],
      ["platform.support_ticket_message", ids.ticketMessageOldClosedA, 0],
      ["platform.webhook_delivery", ids.deliveryOldA, 0],
      ["platform.webhook_delivery", ids.deliveryNewA, 1],
      ["platform.webhook_delivery", ids.deliveryOldB, 1],
    ];
    for (const [table, id, expected] of checks) {
      const result = await pool.query(`select 1 from ${table} where id = $1`, [id]);
      expect(result.rowCount, `${table} ${id}`).toBe(expected);
    }

    const rerun = await app.inject({
      method: "POST",
      url: "/api/v1/platform/retention/run",
      headers: auth(adminAToken),
      payload: { dryRun: false },
    });
    expect((rerun.json() as { totalDeleted: number }).totalDeleted).toBe(0);

    const audit = await pool.query<{ action: string; entity_id: string; data: Record<string, unknown> }>(
      `select action, entity_id, data
         from platform.audit_log
        where tenant_id = $1 and action = 'retention.run'
          and data->>'dryRun' = 'false' and data->>'totalDeleted' = '6'`,
      [tenantA],
    );
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0]).toMatchObject({ action: "retention.run", entity_id: tenantA });

    const tenantBRun = await app.inject({
      method: "POST",
      url: "/api/v1/platform/retention/run",
      headers: auth(adminBToken),
      payload: { dryRun: false },
    });
    expect(tenantBRun.statusCode).toBe(200);
    expect((tenantBRun.json() as { totalDeleted: number }).totalDeleted).toBe(0);
    expect(
      (await pool.query(`select 1 from platform.audit_log where id = $1`, [ids.auditOldB])).rowCount,
    ).toBe(1);
  });
});
