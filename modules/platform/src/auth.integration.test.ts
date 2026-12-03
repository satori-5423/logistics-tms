import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";

import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, preparePlatformDatabase } from "./test-support.ts";

const PASSWORD = "Secret#2026";
const NEW_PASSWORD = "Changed#2026";

describeWithDb("auth refresh and password reset", () => {
  const tenantId = randomUUID();
  const username = `auth-${tenantId.slice(0, 8)}`;
  const email = `${username}@example.test`;
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantId, defaultTenantSlug: "test" });
  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let user: UserRow;
  let otherUser: UserRow;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);

    await pool.query(
      `insert into platform.tenant (id, slug, name) values ($1, $2, $3)`,
      [tenantId, `test-${tenantId.slice(0, 8)}`, "Auth integration test"],
    );
    service = createPlatformService(pool, config);
    user = await service.createUser({
      tenantId,
      username,
      email,
      password: PASSWORD,
      roles: ["staff"],
    });
    otherUser = await service.createUser({
      tenantId,
      username: `${username}-other`,
      email: `${username}-other@example.test`,
      password: PASSWORD,
      roles: ["staff"],
    });

    app = createTestApp({ service });
    const ctx = createTestContext({ db: pool, config });
    registerPlatformRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanupPlatformTenants(pool, [tenantId]);
    await pool?.end();
  });

  async function login(password = PASSWORD) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { login: username, password },
    });
    return { response, body: response.json() as { token: string; refreshToken: string } };
  }

  async function refresh(refreshToken: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: { refreshToken },
    });
  }

  async function me(token: string) {
    return app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });
  }

  it("returns an access and a refresh token on login", async () => {
    const { response, body } = await login();
    expect(response.statusCode).toBe(200);
    expect(body.token).toBeTypeOf("string");
    expect(body.refreshToken).toBeTypeOf("string");
    expect(body.refreshToken).not.toBe(body.token);
  });

  it("rejects an access token whose subject does not own the session family", async () => {
    const session = await login();
    expect(session.response.statusCode).toBe(200);

    const { rows } = await pool.query<{ family_id: string }>(
      `select family_id
         from platform.refresh_token
        where user_id = $1 and revoked_at is null
        order by issued_at desc
        limit 1`,
      [user.id],
    );
    const familyId = rows[0]!.family_id;
    const forged = await service.issueToken(
      { id: otherUser.id, tenantId, roles: otherUser.roles },
      familyId,
    );
    expect(await service.authenticate(forged)).toBeNull();
    expect((await service.authenticate(session.body.token))?.userId).toBe(user.id);
  });

  it("rotates a refresh token and revokes the family when an old one is reused", async () => {
    const first = await login();
    expect(first.response.statusCode).toBe(200);

    const rotated = await refresh(first.body.refreshToken);
    expect(rotated.statusCode).toBe(200);
    const rotatedBody = rotated.json() as {
      token: string;
      refreshToken: string;
      principal: { userId: string };
    };
    expect(rotatedBody.token).toBeTypeOf("string");
    expect(rotatedBody.refreshToken).not.toBe(first.body.refreshToken);
    expect(rotatedBody.principal.userId).toBe(user.id);

    const reused = await refresh(first.body.refreshToken);
    expect(reused.statusCode).toBe(401);

    const afterReuse = await refresh(rotatedBody.refreshToken);
    expect(afterReuse.statusCode).toBe(401);
  });

  it("revokes the refresh token family on logout and stays idempotent", async () => {
    const session = await login();
    const beforeLogout = await me(session.body.token);
    expect(beforeLogout.statusCode).toBe(200);

    const logout = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      payload: { refreshToken: session.body.refreshToken },
    });
    expect(logout.statusCode).toBe(204);

    const refreshAfterLogout = await refresh(session.body.refreshToken);
    expect(refreshAfterLogout.statusCode).toBe(401);

    const accessAfterLogout = await me(session.body.token);
    expect(accessAfterLogout.statusCode).toBe(401);

    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      payload: { refreshToken: randomUUID() },
    });
    expect(unknown.statusCode).toBe(204);
  });

  it("issues a hashed reset token and completes the password reset", async () => {
    const sessionBefore = await login();
    const accessBeforeReset = await me(sessionBefore.body.token);
    expect(accessBeforeReset.statusCode).toBe(200);

    const requestReset = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password-reset/request",
      payload: { email },
    });
    expect(requestReset.statusCode).toBe(202);
    expect(requestReset.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select count(*)::int as count
         from platform.password_reset_token
        where tenant_id = $1 and user_id = $2 and used_at is null`,
      [tenantId, user.id],
    );
    expect(Number(stored.rows[0]?.["count"] ?? 0)).toBeGreaterThan(0);

    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password-reset/request",
      payload: { email: `missing-${randomUUID()}@example.test` },
    });
    expect(unknown.statusCode).toBe(202);

    const reset = await service.requestPasswordReset(tenantId, email);
    expect(reset).not.toBeNull();

    const confirm = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password-reset/confirm",
      payload: { token: reset!.token, password: NEW_PASSWORD },
    });
    expect(confirm.statusCode).toBe(200);

    const reused = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password-reset/confirm",
      payload: { token: reset!.token, password: NEW_PASSWORD },
    });
    expect(reused.statusCode).toBe(401);

    const refreshAfterReset = await refresh(sessionBefore.body.refreshToken);
    expect(refreshAfterReset.statusCode).toBe(401);

    const accessAfterReset = await me(sessionBefore.body.token);
    expect(accessAfterReset.statusCode).toBe(401);

    const oldLogin = await login(PASSWORD);
    expect(oldLogin.response.statusCode).toBe(401);

    const newLogin = await login(NEW_PASSWORD);
    expect(newLogin.response.statusCode).toBe(200);
  });
});
