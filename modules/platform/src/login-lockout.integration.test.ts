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
import { SlidingWindowRateLimiter } from "./rate-limit.ts";
import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

interface UserState {
  failedAttempts: number;
  lockedUntil: Date | null;
}

describeWithDb("login lockout", () => {
  const tenantId = randomUUID();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "test-only-secret-0123456789abcdef0123456789abcdef",
    defaultTenantId: tenantId,
    defaultTenantSlug: "lockout",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let lockUser: UserRow;
  let resetUser: UserRow;
  let expiryUser: UserRow;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
      tenantId,
      `lockout-${tenantId.slice(0, 8)}`,
      "Login lockout test",
    ]);

    service = createPlatformService(pool, config);
    lockUser = await createUser("lock");
    resetUser = await createUser("reset");
    expiryUser = await createUser("expiry");

    app = Fastify({ logger: false });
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

    const highLimit = () => new SlidingWindowRateLimiter({ limit: 1_000, windowMs: 60_000 });
    registerPlatformRoutes(app, ctx, {
      rateLimiters: { loginIp: highLimit(), loginAccount: highLimit(), register: highLimit() },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.query(`delete from platform.audit_log where tenant_id = $1`, [tenantId]);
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

  async function login(user: UserRow, password: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { login: user.username, password },
    });
  }

  async function stateOf(user: UserRow): Promise<UserState> {
    const { rows } = await pool.query(
      `select failed_attempts, locked_until from platform.app_user where id = $1`,
      [user.id],
    );
    const row = rows[0]!;
    return {
      failedAttempts: Number(row["failed_attempts"]),
      lockedUntil: row["locked_until"] == null ? null : new Date(String(row["locked_until"])),
    };
  }

  async function lockoutAudits(user: UserRow): Promise<number> {
    const { rows } = await pool.query(
      `select count(*)::int as count
         from platform.audit_log
        where tenant_id = $1 and action = 'auth.lockout' and entity_id = $2`,
      [tenantId, user.id],
    );
    return Number(rows[0]?.["count"] ?? 0);
  }

  it("locks an account after five consecutive failures and rejects the right password", async () => {
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const response = await login(lockUser, "wrong-password");
      expect(response.statusCode).toBe(401);
      expect(await stateOf(lockUser)).toMatchObject({ failedAttempts: attempt, lockedUntil: null });
    }

    const fifth = await login(lockUser, "wrong-password");
    expect(fifth.statusCode).toBe(401);
    const locked = await stateOf(lockUser);
    expect(locked.failedAttempts).toBe(5);
    expect(locked.lockedUntil).not.toBeNull();
    expect(locked.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);

    const correctWhileLocked = await login(lockUser, PASSWORD);
    expect(correctWhileLocked.statusCode).toBe(401);
    expect((await stateOf(lockUser)).failedAttempts).toBe(5);
    expect(await lockoutAudits(lockUser)).toBe(1);
  });

  it("clears failed attempts after a successful login", async () => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect((await login(resetUser, "wrong-password")).statusCode).toBe(401);
    }
    expect((await stateOf(resetUser)).failedAttempts).toBe(3);

    const success = await login(resetUser, PASSWORD);
    expect(success.statusCode).toBe(200);
    expect(await stateOf(resetUser)).toMatchObject({ failedAttempts: 0, lockedUntil: null });
  });

  it("allows login after the lock expires and resets the counters", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await login(expiryUser, "wrong-password")).statusCode).toBe(401);
    }
    expect((await stateOf(expiryUser)).lockedUntil).not.toBeNull();

    await pool.query(
      `update platform.app_user set locked_until = now() - interval '1 second' where id = $1`,
      [expiryUser.id],
    );

    const success = await login(expiryUser, PASSWORD);
    expect(success.statusCode).toBe(200);
    expect(await stateOf(expiryUser)).toMatchObject({ failedAttempts: 0, lockedUntil: null });
  });
});
