import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";
import { permissionsFor } from "@logistics/contracts";
import { AuditService } from "./ports.ts";
import { registerPlatformRoutes } from "./routes.ts";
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

interface ImpersonationResponse {
  token: string;
  expiresAt: string;
  principal: {
    userId: string;
    tenantId: string;
    username: string;
    roles: string[];
    permissions: string[];
  };
}

function jwtPayload(token: string): Record<string, unknown> {
  const encoded = token.split(".")[1];
  return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<string, unknown>;
}

describeWithDb("admin impersonation", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = createTestConfig({
    defaultTenantId: tenantA,
    defaultTenantSlug: "impersonation",
  });

  let pool: ReturnType<typeof createTestPool>;
  let service: PlatformService;
  let app: ReturnType<typeof createTestApp>;
  let adminA: UserRow;
  let otherAdminA: UserRow;
  let staffA: UserRow;
  let inactiveStaffA: UserRow;
  let adminB: UserRow;
  let staffB: UserRow;
  let adminAToken: string;
  let staffAToken: string;
  let adminBToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    for (const [tenantId, slug] of [
      [tenantA, "impersonate-a"],
      [tenantB, "impersonate-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Impersonation ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    otherAdminA = await createUser(tenantA, "admin-a2", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    inactiveStaffA = await createUser(tenantA, "inactive-a", ["staff"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    staffB = await createUser(tenantB, "staff-b", ["staff"]);
    await pool.query(`update platform.app_user set active = false where id = $1`, [
      inactiveStaffA.id,
    ]);

    adminAToken = await issueTestToken(service, adminA);
    staffAToken = await issueTestToken(service, staffA);
    adminBToken = await issueTestToken(service, adminB);

    app = createTestApp({ service });
    const ctx = createTestContext({
      db: pool,
      config,
      ports: { audit: new AuditService(pool) },
    });
    registerPlatformRoutes(app, ctx);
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

  async function impersonate(token: string, userId: string) {
    return app.inject({
      method: "POST",
      url: `/api/v1/platform/users/${userId}/impersonate`,
      headers: auth(token),
    });
  }

  it("issues a short-lived access-only token for an active non-admin user", async () => {
    const response = await impersonate(adminAToken, staffA.id);
    expect(response.statusCode).toBe(200);
    const body = response.json() as ImpersonationResponse;
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "principal", "token"]);
    expect(body).not.toHaveProperty("refreshToken");
    expect(JSON.stringify(body)).not.toContain("refreshToken");
    expect(body.principal).toMatchObject({
      userId: staffA.id,
      tenantId: tenantA,
      username: staffA.username,
      roles: ["staff"],
      permissions: permissionsFor(staffA.roles),
    });

    const expiresAt = new Date(body.expiresAt).getTime();
    expect(expiresAt - Date.now()).toBeGreaterThan(13 * 60 * 1000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(15 * 60 * 1000 + 5_000);
    const payload = jwtPayload(body.token);
    expect(payload).toMatchObject({
      sub: staffA.id,
      tid: tenantA,
      roles: ["staff"],
    });
    expect(Number(payload["exp"]) - Number(payload["iat"])).toBe(15 * 60);
    expect(typeof payload["sid"]).toBe("string");

    const session = await pool.query<{
      user_id: string;
      tenant_id: string;
      expires_at: Date;
      revoked_at: Date | null;
      user_agent: string | null;
    }>(
      `select user_id, tenant_id, expires_at, revoked_at, user_agent
         from platform.refresh_token
        where family_id = $1`,
      [payload["sid"]],
    );
    expect(session.rows[0]).toMatchObject({
      user_id: staffA.id,
      tenant_id: tenantA,
      revoked_at: null,
      user_agent: "impersonation",
    });
    expect(session.rows[0]!.expires_at.getTime()).toBeLessThanOrEqual(
      Date.now() + 15 * 60 * 1000 + 5_000,
    );

    const principal = await service.authenticate(body.token);
    expect(principal).toMatchObject({
      userId: staffA.id,
      tenantId: tenantA,
      username: staffA.username,
      roles: ["staff"],
      permissions: permissionsFor(staffA.roles),
    });

    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(body.token),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      principal: { userId: staffA.id, tenantId: tenantA, username: staffA.username },
    });

    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/platform/users",
      headers: auth(body.token),
    });
    expect(forbidden.statusCode).toBe(403);

    const audit = await pool.query<{
      actor_user_id: string;
      entity: string;
      entity_id: string;
      action: string;
      data: Record<string, unknown>;
    }>(
      `select actor_user_id, entity, entity_id, action, data
         from platform.audit_log
        where tenant_id = $1 and action = 'user.impersonate'
        order by created_at desc
        limit 1`,
      [tenantA],
    );
    expect(audit.rows[0]).toMatchObject({
      actor_user_id: adminA.id,
      entity: "user",
      entity_id: staffA.id,
      action: "user.impersonate",
      data: { username: staffA.username, expiresAt: body.expiresAt },
    });
    expect(Object.keys(audit.rows[0]!.data).sort()).toEqual(["expiresAt", "username"]);
  });

  it("rejects non-admins, self, admin targets, inactive and cross-tenant targets", async () => {
    const anonymous = await app.inject({
      method: "POST",
      url: `/api/v1/platform/users/${staffA.id}/impersonate`,
    });
    expect(anonymous.statusCode).toBe(401);

    expect((await impersonate(staffAToken, staffA.id)).statusCode).toBe(403);

    for (const targetId of [adminA.id, otherAdminA.id]) {
      const response = await impersonate(adminAToken, targetId);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        error: { code: "CONFLICT", message: "cannot impersonate an admin" },
      });
    }

    expect((await impersonate(adminAToken, inactiveStaffA.id)).statusCode).toBe(404);
    expect((await impersonate(adminAToken, randomUUID())).statusCode).toBe(404);
    expect((await impersonate(adminAToken, staffB.id)).statusCode).toBe(404);
    expect((await impersonate(adminAToken, "not-a-uuid")).statusCode).toBe(400);

    const tenantBResponse = await impersonate(adminBToken, staffB.id);
    expect(tenantBResponse.statusCode).toBe(200);
    expect((tenantBResponse.json() as ImpersonationResponse).principal).toMatchObject({
      userId: staffB.id,
      tenantId: tenantB,
    });
  });
});
