import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";

import { AuditService } from "./ports.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { registerTenantSettingsRoutes } from "./tenant-settings-routes.ts";
import { authHeader as auth, cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, issueTestToken, preparePlatformDatabase } from "./test-support.ts";

const PASSWORD = "Secret#2026";

interface TenantSettings {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
  brandName: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  supportNote: string | null;
}

describeWithDb("tenant settings", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantA, defaultTenantSlug: "tenant-settings" });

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
    pool = createTestPool();
    await preparePlatformDatabase(pool);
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

    app = createTestApp({ service });
    const ctx = createTestContext({ db: pool, config, ports: { audit: new AuditService(pool) } });
    registerTenantSettingsRoutes(app, ctx);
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

  function tokenFor(user: UserRow): Promise<string> {
    return issueTestToken(service, user);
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
      brandName: null,
      logoUrl: null,
      primaryColor: null,
      supportNote: null,
    });
    expect(settings.slug).toContain("settings-a-");

    const other = await getSettings(adminBToken);
    expect(other).toMatchObject({
      id: tenantB,
      name: "Tenant B",
      timezone: "Asia/Shanghai",
      brandName: null,
      logoUrl: null,
      primaryColor: null,
      supportNote: null,
    });

    const branding = await app.inject({ method: "GET", url: "/api/v1/public/branding" });
    expect(branding.statusCode).toBe(200);
    expect(branding.headers["cache-control"]).toBe("public, max-age=60");
    expect(branding.json()).toEqual({
      tenantSlug: settings.slug,
      brandName: "Tenant A",
      logoUrl: null,
      primaryColor: null,
      supportNote: null,
    });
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

  it("updates branding, normalizes values and exposes only the default tenant publicly", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: "/api/v1/platform/tenant",
      headers: auth(adminAToken),
      payload: {
        brandName: "  Aurora Brand  ",
        logoUrl: "  /assets/logo.png  ",
        primaryColor: "#a1b2c3",
        supportNote: "  Need help?  ",
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: tenantA,
      brandName: "Aurora Brand",
      logoUrl: "/assets/logo.png",
      primaryColor: "#A1B2C3",
      supportNote: "Need help?",
    });
    const settings = await getSettings(adminAToken);
    expect(settings).toMatchObject({
      brandName: "Aurora Brand",
      logoUrl: "/assets/logo.png",
      primaryColor: "#A1B2C3",
      supportNote: "Need help?",
    });

    const audit = await pool.query<{ data: Record<string, unknown> }>(
      `select data from platform.audit_log
        where tenant_id = $1 and action = 'tenant.settings.update'
        order by created_at desc
        limit 1`,
      [tenantA],
    );
    expect(audit.rows[0]!.data).toMatchObject({
      id: tenantA,
      brandName: "Aurora Brand",
      logoUrl: "/assets/logo.png",
      primaryColor: "#A1B2C3",
      supportNote: "Need help?",
    });

    const branding = await app.inject({ method: "GET", url: "/api/v1/public/branding" });
    expect(branding.statusCode).toBe(200);
    expect(branding.headers["cache-control"]).toBe("public, max-age=60");
    const publicBody = branding.json() as Record<string, unknown>;
    expect(publicBody).toEqual({
      tenantSlug: settings.slug,
      brandName: "Aurora Brand",
      logoUrl: "/assets/logo.png",
      primaryColor: "#A1B2C3",
      supportNote: "Need help?",
    });
    expect(Object.keys(publicBody).sort()).toEqual([
      "brandName",
      "logoUrl",
      "primaryColor",
      "supportNote",
      "tenantSlug",
    ]);

    const updateOther = await app.inject({
      method: "PATCH",
      url: "/api/v1/platform/tenant",
      headers: auth(adminBToken),
      payload: {
        brandName: "Tenant B Brand",
        logoUrl: "https://cdn.example.test/b.png",
        primaryColor: "#00ff00",
        supportNote: "B support",
      },
    });
    expect(updateOther.statusCode).toBe(200);
    expect((await getSettings(adminBToken)).brandName).toBe("Tenant B Brand");
    const publicAfterOther = await app.inject({ method: "GET", url: "/api/v1/public/branding" });
    expect(publicAfterOther.json()).toMatchObject({ brandName: "Aurora Brand" });
  });

  it("accepts https logo URLs and clears branding back to the tenant name", async () => {
    const httpsLogo = await app.inject({
      method: "PATCH",
      url: "/api/v1/platform/tenant",
      headers: auth(adminAToken),
      payload: { logoUrl: "  https://cdn.example.test/logo.png  " },
    });
    expect(httpsLogo.statusCode).toBe(200);
    expect((httpsLogo.json() as TenantSettings).logoUrl).toBe(
      "https://cdn.example.test/logo.png",
    );

    const previous = await getSettings(adminAToken);
    const cleared = await app.inject({
      method: "PATCH",
      url: "/api/v1/platform/tenant",
      headers: auth(adminAToken),
      payload: {
        brandName: null,
        logoUrl: null,
        primaryColor: null,
        supportNote: null,
      },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toMatchObject({
      brandName: null,
      logoUrl: null,
      primaryColor: null,
      supportNote: null,
    });
    const branding = await app.inject({ method: "GET", url: "/api/v1/public/branding" });
    expect(branding.json()).toEqual({
      tenantSlug: previous.slug,
      brandName: previous.name,
      logoUrl: null,
      primaryColor: null,
      supportNote: null,
    });
  });

  it("returns 404 for public branding when the default tenant is missing", async () => {
    const missingConfig = createTestConfig({
      defaultTenantId: randomUUID(),
      defaultTenantSlug: "missing",
    });
    const missingApp = createTestApp({ service });
    const missingCtx = createTestContext({
      db: pool,
      config: missingConfig,
      ports: { audit: new AuditService(pool) },
    });
    registerTenantSettingsRoutes(missingApp, missingCtx);
    await missingApp.ready();
    try {
      const response = await missingApp.inject({ method: "GET", url: "/api/v1/public/branding" });
      expect(response.statusCode).toBe(404);
    } finally {
      await missingApp.close();
    }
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
      { brandName: "" },
      { brandName: "   " },
      { brandName: "x".repeat(101) },
      { logoUrl: "//evil.example/logo.png" },
      { logoUrl: "relative.png" },
      { logoUrl: "ftp://example.test/logo.png" },
      { logoUrl: "https://" },
      { logoUrl: `/${"x".repeat(500)}` },
      { primaryColor: "#abc" },
      { primaryColor: "red" },
      { primaryColor: "#12345G" },
      { primaryColor: "#AABBCCDD" },
      { supportNote: "x".repeat(501) },
      { unknownField: true },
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
