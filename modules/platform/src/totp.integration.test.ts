import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";

import { AuditService } from "./ports.ts";
import { SlidingWindowRateLimiter } from "./rate-limit.ts";
import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { generateTotpCode } from "./totp.ts";
import { authHeader as auth, cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, issueTestToken, preparePlatformDatabase } from "./test-support.ts";

const PASSWORD = "Secret#2026";

describeWithDb("TOTP two-factor authentication", () => {
  const tenantId = randomUUID();
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantId, defaultTenantSlug: "totp" });

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let setupUser: UserRow;
  let loginUser: UserRow;
  let windowUser: UserRow;
  let disableUser: UserRow;
  let staffUser: UserRow;
  let financeUser: UserRow;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
      tenantId,
      `totp-${tenantId.slice(0, 8)}`,
      "TOTP test",
    ]);

    service = createPlatformService(pool, config);
    setupUser = await createUser("setup", ["admin"]);
    loginUser = await createUser("login", ["admin"]);
    windowUser = await createUser("window", ["admin"]);
    disableUser = await createUser("disable", ["admin"]);
    staffUser = await createUser("staff", ["staff"]);
    financeUser = await createUser("finance", ["finance"]);

    app = createTestApp({ service });
    const ctx = createTestContext({ db: pool, config, ports: { audit: new AuditService(pool) } });

    const highLimit = () => new SlidingWindowRateLimiter({ limit: 1_000, windowMs: 60_000 });
    registerPlatformRoutes(app, ctx, {
      rateLimiters: { loginIp: highLimit(), loginAccount: highLimit(), register: highLimit() },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanupPlatformTenants(pool, [tenantId]);
    await pool?.end();
  });

  async function createUser(
    prefix: string,
    roles: Array<"admin" | "staff" | "finance">,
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

  async function enableTotp(user: UserRow): Promise<{ secret: string; token: string }> {
    const token = await tokenFor(user);
    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/setup",
      headers: auth(token),
    });
    expect(setup.statusCode).toBe(200);
    const secret = setup.json().secret as string;
    const confirm = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/confirm",
      headers: auth(token),
      payload: { code: generateTotpCode(secret) },
    });
    expect(confirm.statusCode).toBe(200);
    return { secret, token };
  }

  async function login(user: UserRow, totpCode?: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        login: user.username,
        password: PASSWORD,
        ...(totpCode === undefined ? {} : { totpCode }),
      },
    });
  }

  async function totpState(user: UserRow) {
    const { rows } = await pool.query(
      `select totp_secret, totp_enabled from platform.app_user where id = $1`,
      [user.id],
    );
    return {
      secret: rows[0]?.["totp_secret"] as string | null,
      enabled: Boolean(rows[0]?.["totp_enabled"]),
    };
  }

  async function auditCount(action: string, user: UserRow): Promise<number> {
    const { rows } = await pool.query(
      `select count(*)::int as count
         from platform.audit_log
        where tenant_id = $1 and action = $2 and entity_id = $3`,
      [tenantId, action, user.id],
    );
    return Number(rows[0]?.["count"] ?? 0);
  }

  it("sets up and confirms TOTP, then writes an enable audit entry", async () => {
    const token = await tokenFor(setupUser);
    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/setup",
      headers: auth(token),
    });
    expect(setup.statusCode).toBe(200);
    const { secret, otpauthUri } = setup.json() as { secret: string; otpauthUri: string };
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(otpauthUri).toContain("otpauth://totp/");
    expect(otpauthUri).toContain(`secret=${secret}`);
    expect(await totpState(setupUser)).toEqual({ secret, enabled: false });

    const wrong = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/confirm",
      headers: auth(token),
      payload: { code: "000000" },
    });
    expect(wrong.statusCode).toBe(401);

    const confirm = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/confirm",
      headers: auth(token),
      payload: { code: generateTotpCode(secret) },
    });
    expect(confirm.statusCode).toBe(200);
    expect(await totpState(setupUser)).toEqual({ secret, enabled: true });
    expect(await auditCount("auth.totp.enable", setupUser)).toBe(1);

    const again = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/setup",
      headers: auth(token),
    });
    expect(again.statusCode).toBe(409);
  });

  it("requires a valid TOTP code when the account has it enabled", async () => {
    const { secret } = await enableTotp(loginUser);

    const missing = await login(loginUser);
    expect(missing.statusCode).toBe(401);

    const wrong = await login(loginUser, generateTotpCode(secret, Date.now() - 90_000));
    expect(wrong.statusCode).toBe(401);

    const correct = await login(loginUser, generateTotpCode(secret));
    expect(correct.statusCode).toBe(200);
    expect(correct.json()).toMatchObject({ token: expect.any(String) });
  });

  it("accepts codes from the previous and next time step", async () => {
    const { secret } = await enableTotp(windowUser);
    expect((await login(windowUser, generateTotpCode(secret, Date.now() - 30_000))).statusCode).toBe(
      200,
    );
    expect((await login(windowUser, generateTotpCode(secret, Date.now() + 30_000))).statusCode).toBe(
      200,
    );
    expect((await login(windowUser, generateTotpCode(secret, Date.now() - 90_000))).statusCode).toBe(
      401,
    );
  });

  it("disables TOTP after verifying the current code and audits it", async () => {
    const { secret, token } = await enableTotp(disableUser);

    const wrong = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/disable",
      headers: auth(token),
      payload: { code: generateTotpCode(secret, Date.now() - 90_000) },
    });
    expect(wrong.statusCode).toBe(401);
    expect((await totpState(disableUser)).enabled).toBe(true);

    const disable = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/disable",
      headers: auth(token),
      payload: { code: generateTotpCode(secret) },
    });
    expect(disable.statusCode).toBe(200);
    expect(await totpState(disableUser)).toEqual({ secret: null, enabled: false });
    expect(await auditCount("auth.totp.disable", disableUser)).toBe(1);
    expect((await login(disableUser)).statusCode).toBe(200);
  });

  it("allows finance accounts and rejects staff accounts", async () => {
    const financeToken = await tokenFor(financeUser);
    const financeSetup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/setup",
      headers: auth(financeToken),
    });
    expect(financeSetup.statusCode).toBe(200);

    const staffToken = await tokenFor(staffUser);
    const staffSetup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/totp/setup",
      headers: auth(staffToken),
    });
    expect(staffSetup.statusCode).toBe(403);
  });
});
