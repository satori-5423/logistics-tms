import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";

import { registerFeatureFlagRoutes } from "./feature-flag-routes.ts";
import { AuditService } from "./ports.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { authHeader as auth, cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, issueTestToken, preparePlatformDatabase } from "./test-support.ts";

const PASSWORD = "Secret#2026";

describeWithDb("feature flags", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const keyPrefix = `ff-${tenantA.slice(0, 8)}-`;
  const alpha = `${keyPrefix}alpha`;
  const beta = `${keyPrefix}beta`;
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantA, defaultTenantSlug: "flags" });

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let adminA: UserRow;
  let adminB: UserRow;
  let staffA: UserRow;
  let adminAToken: string;
  let adminBToken: string;
  let staffAToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    for (const [tenantId, slug] of [
      [tenantA, "flags-a"],
      [tenantB, "flags-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Feature flags ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    adminAToken = await tokenFor(adminA);
    adminBToken = await tokenFor(adminB);
    staffAToken = await tokenFor(staffA);

    app = createTestApp({ service });
    const ctx = createTestContext({ db: pool, config, ports: { audit: new AuditService(pool) } });
    registerFeatureFlagRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.query(`delete from platform.feature_flag where key like $1`, [`${keyPrefix}%`]);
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

  async function list(token: string) {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/feature-flags",
      headers: auth(token),
    });
    expect(response.statusCode).toBe(200);
    return response.json().items as Array<{
      key: string;
      enabled: boolean;
      description: string | null;
    }>;
  }

  async function upsertGlobal(key: string, enabled: boolean, description: string) {
    await pool.query(
      `insert into platform.feature_flag
         (id, tenant_id, key, enabled, description, updated_at)
       values (gen_random_uuid(), null, $1, $2, $3, now())
       on conflict (key) where tenant_id is null
       do update set enabled = excluded.enabled,
                     description = excluded.description,
                     updated_at = now()`,
      [key, enabled, description],
    );
  }

  it("resolves deployment globals and writes only tenant overrides", async () => {
    await upsertGlobal(alpha, true, "global alpha");

    const betaFlag = await app.inject({
      method: "PUT",
      url: `/api/v1/feature-flags/${beta}`,
      headers: auth(adminBToken),
      payload: { enabled: true, description: "tenant B only", tenantId: tenantB },
    });
    expect(betaFlag.statusCode).toBe(200);
    expect(betaFlag.json()).toMatchObject({ key: beta, tenantId: tenantB, enabled: true });

    const tenantAView = await list(staffAToken);
    expect(tenantAView.find((item) => item.key === beta)).toBeUndefined();
    expect(tenantAView.find((item) => item.key === alpha)).toMatchObject({
      key: alpha,
      enabled: true,
      description: "global alpha",
    });

    const override = await app.inject({
      method: "PUT",
      url: `/api/v1/feature-flags/${alpha}`,
      headers: auth(adminAToken),
      payload: { enabled: false, description: "tenant A off" },
    });
    expect(override.statusCode).toBe(200);
    expect(override.json()).toMatchObject({ key: alpha, tenantId: tenantA, enabled: false });

    expect((await list(staffAToken)).find((item) => item.key === alpha)).toMatchObject({
      key: alpha,
      enabled: false,
      description: "tenant A off",
    });
    expect((await list(adminBToken)).find((item) => item.key === alpha)).toMatchObject({
      key: alpha,
      enabled: true,
      description: "global alpha",
    });
  });

  it("deletes only tenant overrides and never global flags", async () => {
    await upsertGlobal(alpha, true, "global alpha");
    const createOverride = await app.inject({
      method: "PUT",
      url: `/api/v1/feature-flags/${alpha}`,
      headers: auth(adminAToken),
      payload: { enabled: false, description: "tenant A off" },
    });
    expect(createOverride.statusCode).toBe(200);

    const deleteOwn = await app.inject({
      method: "DELETE",
      url: `/api/v1/feature-flags/${alpha}`,
      headers: auth(adminAToken),
    });
    expect(deleteOwn.statusCode).toBe(200);
    expect((await list(staffAToken)).find((item) => item.key === alpha)).toMatchObject({
      key: alpha,
      enabled: true,
      description: "global alpha",
    });

    await app.inject({
      method: "PUT",
      url: `/api/v1/feature-flags/${alpha}`,
      headers: auth(adminAToken),
      payload: { enabled: false, description: "tenant A off" },
    });
    const crossTenant = await app.inject({
      method: "DELETE",
      url: `/api/v1/feature-flags/${alpha}?tenantId=${tenantB}`,
      headers: auth(adminAToken),
    });
    expect(crossTenant.statusCode).toBe(403);
    expect((await list(staffAToken)).find((item) => item.key === alpha)).toMatchObject({
      key: alpha,
      enabled: false,
      description: "tenant A off",
    });

    const deleteWithOwnTenant = await app.inject({
      method: "DELETE",
      url: `/api/v1/feature-flags/${alpha}?tenantId=${tenantA}`,
      headers: auth(adminAToken),
    });
    expect(deleteWithOwnTenant.statusCode).toBe(200);

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/feature-flags/${alpha}`,
      headers: auth(adminAToken),
    });
    expect(missing.statusCode).toBe(404);
    expect((await list(staffAToken)).find((item) => item.key === alpha)).toMatchObject({
      key: alpha,
      enabled: true,
      description: "global alpha",
    });
  });

  it("requires authentication and platform admin for mutations", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/feature-flags" });
    expect(anonymous.statusCode).toBe(401);

    expect((await app.inject({ method: "GET", url: "/api/v1/feature-flags", headers: auth(staffAToken) })).statusCode).toBe(200);

    const staffPut = await app.inject({
      method: "PUT",
      url: `/api/v1/feature-flags/${alpha}`,
      headers: auth(staffAToken),
      payload: { enabled: true },
    });
    expect(staffPut.statusCode).toBe(403);

    const staffDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/feature-flags/${alpha}`,
      headers: auth(staffAToken),
    });
    expect(staffDelete.statusCode).toBe(403);

    for (const payload of [
      { enabled: true, tenantId: randomUUID() },
      { enabled: true, tenantId: tenantB },
    ]) {
      const crossTenant = await app.inject({
        method: "PUT",
        url: `/api/v1/feature-flags/${alpha}`,
        headers: auth(adminAToken),
        payload,
      });
      expect(crossTenant.statusCode).toBe(403);
    }
  });

  it("writes feature flag audit entries", async () => {
    const { rows } = await pool.query(
      `select count(*)::int as count
         from platform.audit_log
        where tenant_id = $1 and action like 'feature_flag.%' and entity_id = $2`,
      [tenantA, alpha],
    );
    expect(Number(rows[0]?.["count"] ?? 0)).toBeGreaterThan(0);
  });
});
