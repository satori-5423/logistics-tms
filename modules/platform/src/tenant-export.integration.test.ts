import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";
import { AuditService } from "./ports.ts";
import { registerTenantExportRoutes } from "./tenant-export-routes.ts";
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

describeWithDb("tenant data export", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const suffix = tenantA.slice(0, 8);
  const slugA = `export-a-${suffix}`;
  const slugB = `export-b-${tenantB.slice(0, 8)}`;
  const globalFlagKey = `export-flag-${suffix}`;
  const inviteTokenHashA = `invite-hash-a-${suffix}`;
  const apiSecretHashA = `api-secret-hash-a-${suffix}`;
  const config: AppConfig = createTestConfig({
    defaultTenantId: tenantA,
    defaultTenantSlug: slugA,
  });

  let pool: ReturnType<typeof createTestPool>;
  let service: PlatformService;
  let app: ReturnType<typeof createTestApp>;
  let adminA: UserRow;
  let staffA: UserRow;
  let customerA: UserRow;
  let adminAToken: string;
  let staffAToken: string;
  let adminBToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    await pool.query(
      `insert into platform.tenant (id, slug, name, timezone, currency, locale)
       values ($1, $2, $3, 'Asia/Tokyo', 'JPY', 'ja')`,
      [tenantA, slugA, "Export Tenant A"],
    );
    await pool.query(
      `insert into platform.tenant (id, slug, name, timezone, currency, locale)
       values ($1, $2, $3, 'UTC', 'EUR', 'en')`,
      [tenantB, slugB, "Export Tenant B"],
    );

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    customerA = await createUser(tenantA, "customer-a", ["customer"]);
    const customerId = randomUUID();
    await pool.query(
      `update platform.app_user set customer_id = $1, customer_status = 'active' where id = $2`,
      [customerId, customerA.id],
    );
    const adminB = await createUser(tenantB, "admin-b", ["admin"]);
    adminAToken = await issueTestToken(service, adminA);
    staffAToken = await issueTestToken(service, staffA);
    adminBToken = await issueTestToken(service, adminB);

    await pool.query(
      `insert into platform.user_invite
         (id, tenant_id, email, roles, token_hash, expires_at, created_by, accepted_at)
       values
         (gen_random_uuid(), $1, 'pending@example.test', $2::text[], $3,
          now() + interval '7 days', $4, null),
         (gen_random_uuid(), $1, 'accepted@example.test', $5::text[], $6,
          now() + interval '7 days', $4, now()),
         (gen_random_uuid(), $7, 'tenant-b-invite@example.test', $2::text[], $8,
          now() + interval '7 days', $9, null)`,
      [
        tenantA,
        ["staff", "driver"],
        inviteTokenHashA,
        adminA.id,
        ["warehouse"],
        `invite-hash-a-accepted-${suffix}`,
        tenantB,
        `invite-hash-b-${suffix}`,
        adminB.id,
      ],
    );

    await pool.query(
      `insert into platform.api_key
         (id, tenant_id, customer_id, name, prefix, secret_hash, roles, created_at, last_used_at, revoked_at)
       values
         (gen_random_uuid(), $1, $2, 'Active Key', $3, $4, $5::text[],
          now() - interval '2 days', now() - interval '1 day', null),
         (gen_random_uuid(), $1, null, 'Revoked Key', $6, $7, $5::text[],
          now() - interval '3 days', null, now() - interval '1 day')`,
      [
        tenantA,
        customerId,
        `export-prefix-a-${suffix}`,
        apiSecretHashA,
        ["customer"],
        `export-prefix-b-${suffix}`,
        `api-secret-hash-revoked-${suffix}`,
      ],
    );

    await pool.query(
      `insert into platform.feature_flag
         (id, tenant_id, key, enabled, description, updated_at)
       values
         (gen_random_uuid(), null, $1, true, 'global', now()),
         (gen_random_uuid(), $2, $1, false, 'tenant A override', now()),
         (gen_random_uuid(), $3, $1, true, 'tenant B override', now())`,
      [globalFlagKey, tenantA, tenantB],
    );

    await pool.query(
      `insert into platform.tenant_quota
         (tenant_id, max_storage_bytes, max_requests_per_minute)
       values ($1, 1234, 56), ($2, 999, 11)`,
      [tenantA, tenantB],
    );

    await pool.query(
      `insert into platform.audit_log
         (id, tenant_id, actor_user_id, action, entity, entity_id, data, created_at)
       values
         (gen_random_uuid(), $1, $2, 'a.one', 'thing', '1', '{"n":1}'::jsonb, now() - interval '1 minute'),
         (gen_random_uuid(), $1, $2, 'a.two', 'thing', '2', '{"n":2}'::jsonb, now() - interval '2 minutes'),
         (gen_random_uuid(), $1, $2, 'a.three', 'thing', '3', '{"n":3}'::jsonb, now() - interval '3 minutes'),
         (gen_random_uuid(), $3, null, 'b.only.action', 'thing', '4', '{"n":4}'::jsonb, now())`,
      [tenantA, adminA.id, tenantB],
    );

    app = createTestApp({ service });
    const ctx = createTestContext({
      db: pool,
      config,
      ports: { audit: new AuditService(pool) },
    });
    registerTenantExportRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.query(`delete from platform.feature_flag where key = $1`, [globalFlagKey]);
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
    await pool?.end();
  });

  async function createUser(
    tenantId: string,
    prefix: string,
    roles: Array<"admin" | "staff" | "customer">,
  ): Promise<UserRow> {
    const idSuffix = randomUUID().slice(0, 8);
    return service.createUser({
      tenantId,
      username: `${prefix}-${idSuffix}`,
      email: `${prefix}-${idSuffix}@example.test`,
      password: PASSWORD,
      roles,
    });
  }

  it("exports tenant metadata without hashes or other tenants and writes audit", async () => {
    const hashes = await pool.query<{ password_hash: string }>(
      `select password_hash from platform.app_user where tenant_id = any($1::uuid[])`,
      [[tenantA, tenantB]],
    );
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenants/current/export",
      headers: auth(adminAToken),
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.headers["content-disposition"]).toBe(
      `attachment; filename="tenant-export-${slugA}.json"`,
    );

    const archive = response.json() as {
      version: number;
      exportedAt: string;
      tenant: Record<string, unknown>;
      users: Array<Record<string, unknown>>;
      invites: Array<Record<string, unknown>>;
      apiKeys: Array<Record<string, unknown>>;
      featureFlags: Array<Record<string, unknown>>;
      tenantQuota: Record<string, unknown>;
      auditLogs: Array<Record<string, unknown>>;
    };
    expect(archive.version).toBe(1);
    expect(Number.isFinite(new Date(archive.exportedAt).getTime())).toBe(true);
    expect(archive.tenant).toEqual({
      id: tenantA,
      slug: slugA,
      name: "Export Tenant A",
      timezone: "Asia/Tokyo",
      currency: "JPY",
      locale: "ja",
    });

    expect(archive.users.find((user) => user["id"] === adminA.id)).toMatchObject({
      username: adminA.username,
      email: adminA.email,
      active: true,
      customerId: null,
      customerStatus: "none",
      roles: ["admin"],
    });
    expect(archive.users.find((user) => user["id"] === customerA.id)).toMatchObject({
      customerStatus: "active",
      roles: ["customer"],
    });
    for (const user of archive.users) {
      expect(user).not.toHaveProperty("password_hash");
      expect(user).not.toHaveProperty("passwordHash");
    }

    expect(archive.invites).toHaveLength(2);
    expect(archive.invites).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          email: "pending@example.test",
          roles: ["staff", "driver"],
          status: "PENDING",
          acceptedAt: null,
        }),
        expect.objectContaining({
          email: "accepted@example.test",
          roles: ["warehouse"],
          status: "ACCEPTED",
        }),
      ]),
    );
    expect(archive.apiKeys).toHaveLength(2);
    expect(archive.apiKeys.find((key) => key["name"] === "Active Key")).toMatchObject({
      roles: ["customer"],
      revokedAt: null,
    });
    expect(archive.apiKeys.find((key) => key["name"] === "Revoked Key")?.revokedAt).toEqual(
      expect.any(String),
    );
    for (const key of archive.apiKeys) {
      expect(key).not.toHaveProperty("secretHash");
      expect(key).not.toHaveProperty("secret_hash");
      expect(key).not.toHaveProperty("token");
    }

    expect(archive.featureFlags).toHaveLength(1);
    expect(archive.featureFlags[0]).toMatchObject({
      key: globalFlagKey,
      enabled: false,
      description: "tenant A override",
    });
    expect(archive.featureFlags[0]).not.toHaveProperty("tenantId");
    expect(archive.tenantQuota).toMatchObject({
      tenantId: tenantA,
      maxStorageBytes: 1234,
      maxRequestsPerMinute: 56,
    });
    expect(archive.auditLogs.map((log) => log["action"])).toEqual([
      "a.one",
      "a.two",
      "a.three",
    ]);

    const serialized = JSON.stringify(archive);
    for (const hash of hashes.rows.map((row) => row.password_hash)) {
      expect(serialized).not.toContain(hash);
    }
    expect(serialized).not.toContain(inviteTokenHashA);
    expect(serialized).not.toContain(apiSecretHashA);
    expect(serialized).not.toContain("b.only.action");
    expect(serialized).not.toContain("tenant-b-invite@example.test");
    expect(serialized).not.toContain("tenant B override");

    const audit = await pool.query<{
      action: string;
      entity_id: string;
      data: { exportedAt: string; counts: Record<string, number> };
    }>(
      `select action, entity_id, data
         from platform.audit_log
        where tenant_id = $1 and action = 'tenant.export'
        order by created_at desc
        limit 1`,
      [tenantA],
    );
    expect(audit.rows[0]).toMatchObject({
      action: "tenant.export",
      entity_id: tenantA,
      data: {
        exportedAt: archive.exportedAt,
        counts: {
          users: archive.users.length,
          invites: archive.invites.length,
          apiKeys: archive.apiKeys.length,
          featureFlags: archive.featureFlags.length,
          auditLogs: archive.auditLogs.length,
        },
      },
    });
  });

  it("requires platform admin and isolates tenant archives", async () => {
    const anonymous = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenants/current/export",
    });
    expect(anonymous.statusCode).toBe(401);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenants/current/export",
      headers: auth(staffAToken),
    });
    expect(staff.statusCode).toBe(403);

    const tenantBResponse = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenants/current/export",
      headers: auth(adminBToken),
    });
    expect(tenantBResponse.statusCode).toBe(200);
    expect(tenantBResponse.headers["content-disposition"]).toBe(
      `attachment; filename="tenant-export-${slugB}.json"`,
    );
    const archiveB = tenantBResponse.json() as {
      tenant: { id: string };
      users: Array<{ id: string }>;
      invites: Array<{ email: string }>;
      featureFlags: Array<{ description: string }>;
      tenantQuota: { maxRequestsPerMinute: number };
      auditLogs: Array<{ action: string }>;
    };
    expect(archiveB.tenant.id).toBe(tenantB);
    expect(archiveB.users.every((user) => user.id !== adminA.id)).toBe(true);
    expect(archiveB.invites.map((invite) => invite.email)).toContain(
      "tenant-b-invite@example.test",
    );
    expect(archiveB.featureFlags.map((flag) => flag.description)).toEqual([
      "tenant B override",
    ]);
    expect(archiveB.tenantQuota.maxRequestsPerMinute).toBe(11);
    expect(archiveB.auditLogs.map((log) => log.action)).toEqual(["b.only.action"]);
  });
});
