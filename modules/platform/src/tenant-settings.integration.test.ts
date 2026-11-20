import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { AuditService } from "./ports.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { registerTenantSettingsRoutes } from "./tenant-settings-routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

interface TenantSettings {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
}

describeWithDb("tenant settings", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "tenant-settings-secret-0123456789abcdef",
    defaultTenantId: tenantA,
    defaultTenantSlug: "tenant-settings",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let adminA: UserRow;
  let staffA: UserRow;
  let adminB: UserRow;
  let adminAToken: string;
  let staffAToken: string;
  let adminBToken: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
      tenantA,
      `settings-a-${tenantA.slice(0, 8)}`,
      "Tenant A",
    ]);
    await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
      tenantB,
      `settings-b-${tenantB.slice(0, 8)}`,
      "Tenant B",
    ]);

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    adminAToken = await tokenFor(adminA);
    staffAToken = await tokenFor(staffA);
    adminBToken = await tokenFor(adminB);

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
        audit: new AuditService(pool),
      } as unknown as Ports,
    } as unknown as ModuleContext;
    registerTenantSettingsRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const tenantId of [tenantA, tenantB]) {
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

  async function getSettings(token: string) {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant",
      headers: auth(token),
    });
    expect(response.statusCode).toBe(200);
    return response.json() as TenantSettings;
  }

  it("reads defaults for the caller tenant only", async () => {
    const settings = await getSettings(adminAToken);
    expect(settings).toMatchObject({
      id: tenantA,
      name: "Tenant A",
      timezone: "Asia/Shanghai",
      currency: "CNY",
      locale: "zh-CN",
    });
    expect(settings.slug).toContain("settings-a-");

    const other = await getSettings(adminBToken);
    expect(other).toMatchObject({ id: tenantB, name: "Tenant B", timezone: "Asia/Shanghai" });
  });

  it("requires platform admin", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/platform/tenant" });
    expect(anonymous.statusCode).toBe(401);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant",
      headers: auth(staffAToken),
    });
    expect(staff.statusCode).toBe(403);

    const patch = await app.inject({
      method: "PATCH",
      url: "/api/v1/platform/tenant",
      headers: auth(staffAToken),
      payload: { name: "Nope" },
    });
    expect(patch.statusCode).toBe(403);
  });

  it("updates all settings and writes one audit entry", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: "/api/v1/platform/tenant",
      headers: auth(adminAToken),
      payload: {
        name: "Aurora Logistics",
        timezone: "America/New_York",
        currency: "USD",
        locale: "en",
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: tenantA,
      name: "Aurora Logistics",
      timezone: "America/New_York",
      currency: "USD",
      locale: "en",
    });

    const persisted = await pool.query<TenantSettings>(
      `select id, slug, name, timezone, currency, locale from platform.tenant where id = $1`,
      [tenantA],
    );
    expect(persisted.rows[0]).toMatchObject({
      name: "Aurora Logistics",
      timezone: "America/New_York",
      currency: "USD",
      locale: "en",
    });

    const audit = await pool.query<{ action: string; entity: string; entity_id: string }>(
      `select action, entity, entity_id
         from platform.audit_log
        where tenant_id = $1 and action = 'tenant.settings.update'
        order by created_at desc
        limit 1`,
      [tenantA],
    );
    expect(audit.rows[0]).toMatchObject({
      action: "tenant.settings.update",
      entity: "tenant",
      entity_id: tenantA,
    });
  });

  it("supports partial updates without touching other tenants", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: "/api/v1/platform/tenant",
      headers: auth(adminAToken),
      payload: { currency: "EUR" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      name: "Aurora Logistics",
      timezone: "America/New_York",
      currency: "EUR",
      locale: "en",
    });

    const other = await getSettings(adminBToken);
    expect(other).toMatchObject({
      name: "Tenant B",
      timezone: "Asia/Shanghai",
      currency: "CNY",
      locale: "zh-CN",
    });
  });

  it("rejects invalid values without changing the tenant", async () => {
    const before = await getSettings(adminAToken);
    const auditBefore = await pool.query<{ count: number }>(
      `select count(*)::int as count from platform.audit_log
        where tenant_id = $1 and action = 'tenant.settings.update'`,
      [tenantA],
    );

    const invalid: Array<Record<string, unknown>> = [
      {},
      { name: "   " },
      { timezone: "Mars/Olympus" },
      { currency: "usd" },
      { currency: "USDX" },
      { currency: 100 },
      { locale: "fr" },
      { locale: "zh-cn" },
    ];
    for (const payload of invalid) {
      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/platform/tenant",
        headers: auth(adminAToken),
        payload,
      });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }

    const after = await getSettings(adminAToken);
    expect(after).toEqual(before);
    const auditAfter = await pool.query<{ count: number }>(
      `select count(*)::int as count from platform.audit_log
        where tenant_id = $1 and action = 'tenant.settings.update'`,
      [tenantA],
    );
    expect(auditAfter.rows[0]!.count).toBe(auditBefore.rows[0]!.count);
  });
});
