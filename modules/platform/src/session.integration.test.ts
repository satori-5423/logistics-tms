import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { SlidingWindowRateLimiter } from "./rate-limit.ts";
import { registerPlatformRoutes } from "./routes.ts";
import { registerSessionRoutes } from "./session-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

describeWithDb("current-user sessions", () => {
  const tenantId = randomUUID();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "test-only-secret-0123456789abcdef0123456789abcdef",
    defaultTenantId: tenantId,
    defaultTenantSlug: "sessions",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let user: UserRow;
  let otherUser: UserRow;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
      tenantId,
      `sessions-${tenantId.slice(0, 8)}`,
      "Sessions test",
    ]);

    service = createPlatformService(pool, config);
    user = await createUser("sessions-user");
    otherUser = await createUser("sessions-other");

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

    const highLimit = () => new SlidingWindowRateLimiter({ limit: 1000, windowMs: 60_000 });
    registerPlatformRoutes(app, ctx, {
      rateLimiters: { loginIp: highLimit(), loginAccount: highLimit(), register: highLimit() },
    });
    registerSessionRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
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
      roles: ["staff"],
    });
  }

  function auth(token: string) {
    return { authorization: `Bearer ${token}` };
  }

  async function me(token: string) {
    return app.inject({ method: "GET", url: "/api/v1/auth/me", headers: auth(token) });
  }

  it("lists active sessions with device metadata and never the token", async () => {
    const first = await service.issueSession(
      { id: user.id, tenantId: user.tenant_id, roles: user.roles },
      "Agent/1",
    );
    const second = await service.issueSession(
      { id: user.id, tenantId: user.tenant_id, roles: user.roles },
      "Agent/2",
    );
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "user-agent": "Agent/3" },
      payload: { login: user.username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/auth/sessions",
      headers: auth(first.token),
    });
    expect(list.statusCode).toBe(200);
    const items = list.json().items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(3);
    expect(items.map((item) => item["userAgent"])).toEqual(
      expect.arrayContaining(["Agent/1", "Agent/2", "Agent/3"]),
    );
    for (const item of items) {
      expect(item["id"]).toEqual(expect.any(String));
      expect(item["createdAt"]).toEqual(expect.any(String));
      expect(item["expiresAt"]).toEqual(expect.any(String));
      expect(item).not.toHaveProperty("refreshToken");
      expect(item).not.toHaveProperty("token");
    }

    // Keep the other user's session out of this account's list.
    const other = await service.issueSession(
      { id: otherUser.id, tenantId: otherUser.tenant_id, roles: otherUser.roles },
      "Agent/other",
    );
    expect((await me(other.token)).statusCode).toBe(200);
    expect(items.map((item) => item["userAgent"])).not.toContain("Agent/other");
    expect(second.refreshToken).toBeTypeOf("string");
  });

  it("revokes one owned session and rejects sessions owned by another user", async () => {
    const first = await service.issueSession(
      { id: user.id, tenantId: user.tenant_id, roles: user.roles },
      "List/1",
    );
    const second = await service.issueSession(
      { id: user.id, tenantId: user.tenant_id, roles: user.roles },
      "List/2",
    );
    const other = await service.issueSession(
      { id: otherUser.id, tenantId: otherUser.tenant_id, roles: otherUser.roles },
      "List/other",
    );

    const current = await service.listSessions(user.tenant_id, user.id);
    const secondId = current.find((session) => session.userAgent === "List/2")!.id;
    const otherId = (await service.listSessions(otherUser.tenant_id, otherUser.id))[0]!.id;

    const crossUser = await app.inject({
      method: "DELETE",
      url: `/api/v1/auth/sessions/${otherId}`,
      headers: auth(first.token),
    });
    expect(crossUser.statusCode).toBe(404);
    expect((await me(other.token)).statusCode).toBe(200);

    const revoke = await app.inject({
      method: "DELETE",
      url: `/api/v1/auth/sessions/${secondId}`,
      headers: auth(first.token),
    });
    expect(revoke.statusCode).toBe(200);
    expect((await me(second.token)).statusCode).toBe(401);
    expect((await me(first.token)).statusCode).toBe(200);
  });

  it("revokes all other sessions while keeping the current refresh family", async () => {
    const current = await service.issueSession(
      { id: user.id, tenantId: user.tenant_id, roles: user.roles },
      "Keep/current",
    );
    const other = await service.issueSession(
      { id: user.id, tenantId: user.tenant_id, roles: user.roles },
      "Keep/other",
    );

    const revoke = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/sessions",
      headers: auth(current.token),
      payload: { refreshToken: current.refreshToken },
    });
    expect(revoke.statusCode).toBe(200);
    expect(revoke.json()).toMatchObject({ ok: true, revoked: expect.any(Number) });
    expect((await me(current.token)).statusCode).toBe(200);
    expect((await me(other.token)).statusCode).toBe(401);
  });

  it("revokes everything when the current session cannot be identified", async () => {
    const current = await service.issueSession(
      { id: user.id, tenantId: user.tenant_id, roles: user.roles },
      "Keep/none",
    );
    const revoke = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/sessions",
      headers: auth(current.token),
    });
    expect(revoke.statusCode).toBe(200);
    expect((await me(current.token)).statusCode).toBe(401);
  });

  it("requires authentication and rejects invalid session ids", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/auth/sessions" });
    expect(anonymous.statusCode).toBe(401);

    const session = await service.issueSession({
      id: user.id,
      tenantId: user.tenant_id,
      roles: user.roles,
    });
    const invalid = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/sessions/not-a-uuid",
      headers: auth(session.token),
    });
    expect(invalid.statusCode).toBe(400);
  });
});
