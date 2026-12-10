import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";
import { AuditService } from "./ports.ts";
import { SlidingWindowRateLimiter } from "./rate-limit.ts";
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

interface InviteItem {
  id: string;
  email: string;
  roles: string[];
  status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
  inviteUrl?: string;
}

function tokenFrom(invite: InviteItem): string {
  const token = new URL(invite.inviteUrl!, "http://localhost").searchParams.get("token");
  expect(token).toBeTruthy();
  return token!;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

describeWithDb("platform user invites", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = createTestConfig({
    defaultTenantId: tenantA,
    defaultTenantSlug: "invites",
  });

  let pool: ReturnType<typeof createTestPool>;
  let service: PlatformService;
  let app: ReturnType<typeof createTestApp>;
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
      [tenantA, "invites-a"],
      [tenantB, "invites-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Invites ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    adminAToken = await issueTestToken(service, adminA);
    adminBToken = await issueTestToken(service, adminB);
    staffAToken = await issueTestToken(service, staffA);

    app = createTestApp({ service });
    const ctx = createTestContext({
      db: pool,
      config,
      ports: { audit: new AuditService(pool) },
    });
    registerPlatformRoutes(app, ctx, {
      rateLimiters: {
        register: new SlidingWindowRateLimiter({ limit: 1_000, windowMs: 60_000 }),
      },
    });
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

  async function createInvite(
    token: string,
    overrides: { email?: string; roles?: string[] } = {},
  ): Promise<InviteItem> {
    const suffix = randomUUID().slice(0, 8);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/platform/invites",
      headers: auth(token),
      payload: {
        email: overrides.email ?? `invite-${suffix}@example.test`,
        roles: overrides.roles ?? ["staff"],
      },
    });
    expect(response.statusCode).toBe(201);
    return response.json() as InviteItem;
  }

  async function listInvites(token: string): Promise<InviteItem[]> {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/invites",
      headers: auth(token),
    });
    expect(response.statusCode).toBe(200);
    return (response.json() as { items: InviteItem[] }).items;
  }

  function acceptInvite(token: string, username: string, onApp = app, ip?: string) {
    return onApp.inject({
      method: "POST",
      url: "/api/v1/auth/accept-invite",
      ...(ip ? { remoteAddress: ip } : {}),
      payload: { token, username, password: PASSWORD },
    });
  }

  it("creates invites, masks tokens in lists and requires platform admin", async () => {
    const email = `Mixed.Case-${randomUUID().slice(0, 8)}@Example.test`;
    const created = await createInvite(adminAToken, {
      email,
      roles: ["staff", "driver", "staff"],
    });
    expect(created).toMatchObject({
      email: email.toLowerCase(),
      roles: ["staff", "driver"],
      status: "PENDING",
      acceptedAt: null,
    });
    expect(created.inviteUrl).toContain("/accept-invite?token=");
    expect(created).not.toHaveProperty("token");
    expect(created).not.toHaveProperty("tokenHash");
    const token = tokenFrom(created);

    const row = await pool.query<{
      email: string;
      roles: string[];
      token_hash: string;
      created_by: string;
      expires_at: Date;
    }>(
      `select email, roles, token_hash, created_by, expires_at
         from platform.user_invite where id = $1`,
      [created.id],
    );
    expect(row.rows[0]).toMatchObject({
      email: email.toLowerCase(),
      roles: ["staff", "driver"],
      created_by: adminA.id,
    });
    expect(row.rows[0]!.token_hash).toBe(sha256(token));
    const expiresIn = row.rows[0]!.expires_at.getTime() - Date.now();
    expect(expiresIn).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(expiresIn).toBeLessThan(8 * 24 * 60 * 60 * 1000);

    const items = await listInvites(adminAToken);
    const listed = items.find((item) => item.id === created.id)!;
    expect(listed).toMatchObject({ status: "PENDING", email: email.toLowerCase() });
    expect(listed).not.toHaveProperty("inviteUrl");
    expect(JSON.stringify(items)).not.toContain(token);
    expect(JSON.stringify(items)).not.toContain(row.rows[0]!.token_hash);
    expect(await listInvites(adminBToken)).toEqual([]);

    const audit = await pool.query(
      `select action, entity_id from platform.audit_log
        where tenant_id = $1 and action = 'invite.create' and entity_id = $2`,
      [tenantA, created.id],
    );
    expect(audit.rowCount).toBe(1);

    for (const [method, url] of [
      ["GET", "/api/v1/platform/invites"],
      ["POST", "/api/v1/platform/invites"],
      ["DELETE", `/api/v1/platform/invites/${created.id}`],
    ] as const) {
      const anonymous = await app.inject({ method, url });
      expect(anonymous.statusCode, `${method} ${url}`).toBe(401);
      const staff = await app.inject({
        method,
        url,
        headers: auth(staffAToken),
        ...(method === "POST" ? { payload: { email: email, roles: ["staff"] } } : {}),
      });
      expect(staff.statusCode, `${method} ${url}`).toBe(403);
    }

    for (const payload of [
      { email: "not-an-email", roles: ["staff"] },
      { email: email, roles: [] },
      { email: email, roles: ["customer"] },
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/platform/invites",
        headers: auth(adminAToken),
        payload,
      });
      expect(response.statusCode).toBe(400);
    }
  });

  it("revokes only pending invites in the caller tenant", async () => {
    const pending = await createInvite(adminAToken);
    const revoked = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/invites/${pending.id}`,
      headers: auth(adminAToken),
    });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json()).toEqual({ ok: true });
    expect((await listInvites(adminAToken)).find((item) => item.id === pending.id)?.status).toBe(
      "REVOKED",
    );
    const audit = await pool.query(
      `select action from platform.audit_log
        where tenant_id = $1 and action = 'invite.revoke' and entity_id = $2`,
      [tenantA, pending.id],
    );
    expect(audit.rowCount).toBe(1);

    const again = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/invites/${pending.id}`,
      headers: auth(adminAToken),
    });
    expect(again.statusCode).toBe(409);

    const crossTenant = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/invites/${pending.id}`,
      headers: auth(adminBToken),
    });
    expect(crossTenant.statusCode).toBe(404);

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/invites/${randomUUID()}`,
      headers: auth(adminAToken),
    });
    expect(missing.statusCode).toBe(404);

    const invalid = await app.inject({
      method: "DELETE",
      url: "/api/v1/platform/invites/not-a-uuid",
      headers: auth(adminAToken),
    });
    expect(invalid.statusCode).toBe(400);

    const expired = await createInvite(adminAToken);
    await pool.query(
      `update platform.user_invite set expires_at = now() - interval '1 hour' where id = $1`,
      [expired.id],
    );
    const deleteExpired = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/invites/${expired.id}`,
      headers: auth(adminAToken),
    });
    expect(deleteExpired.statusCode).toBe(409);
    expect((await listInvites(adminAToken)).find((item) => item.id === expired.id)?.status).toBe(
      "EXPIRED",
    );
  });

  it("accepts an invite once, creates the user and writes audit", async () => {
    const invite = await createInvite(adminAToken, { roles: ["staff", "driver"] });
    const token = tokenFrom(invite);
    const username = `invited-${randomUUID().slice(0, 8)}`;

    const rejectedBefore = await app.inject({
      method: "POST",
      url: "/api/v1/auth/accept-invite",
      payload: { token: "not-a-valid-token", username, password: PASSWORD },
    });
    expect(rejectedBefore.statusCode).toBe(400);

    const accepted = await acceptInvite(token, username);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toEqual({ ok: true });

    const user = await pool.query<{
      id: string;
      email: string;
      password_hash: string;
      customer_status: string;
    }>(
      `select id, email, password_hash, customer_status
         from platform.app_user where tenant_id = $1 and username = $2`,
      [tenantA, username],
    );
    expect(user.rows[0]).toMatchObject({
      email: invite.email,
      customer_status: "none",
    });
    expect(await service.verifyPassword(PASSWORD, user.rows[0]!.password_hash)).toBe(true);
    const roles = await pool.query<{ role: string }>(
      `select role from platform.user_role where user_id = $1 order by role`,
      [user.rows[0]!.id],
    );
    expect(roles.rows.map((row) => row.role)).toEqual(["driver", "staff"]);

    const acceptedRow = await pool.query<{ accepted_at: Date | null }>(
      `select accepted_at from platform.user_invite where id = $1`,
      [invite.id],
    );
    expect(acceptedRow.rows[0]!.accepted_at).not.toBeNull();
    expect((await listInvites(adminAToken)).find((item) => item.id === invite.id)?.status).toBe(
      "ACCEPTED",
    );

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { login: username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    expect((login.json() as { principal: { roles: string[] } }).principal.roles).toEqual(
      expect.arrayContaining(["staff", "driver"]),
    );

    const audit = await pool.query(
      `select action from platform.audit_log
        where tenant_id = $1 and action = 'invite.accept' and entity_id = $2`,
      [tenantA, invite.id],
    );
    expect(audit.rowCount).toBe(1);

    const replay = await acceptInvite(token, `replay-${randomUUID().slice(0, 8)}`);
    expect(replay.statusCode).toBe(400);
    const replayCount = await pool.query<{ count: number }>(
      `select count(*)::int as count from platform.app_user where email = $1`,
      [invite.email],
    );
    expect(replayCount.rows[0]!.count).toBe(1);

    const revokeAccepted = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/invites/${invite.id}`,
      headers: auth(adminAToken),
    });
    expect(revokeAccepted.statusCode).toBe(409);
  });

  it("rejects expired invites and username or email conflicts without consuming the invite", async () => {
    const expired = await createInvite(adminAToken);
    await pool.query(
      `update platform.user_invite set expires_at = now() - interval '1 minute' where id = $1`,
      [expired.id],
    );
    const expiredAccept = await acceptInvite(
      tokenFrom(expired),
      `expired-${randomUUID().slice(0, 8)}`,
    );
    expect(expiredAccept.statusCode).toBe(400);
    expect(
      (await pool.query(`select accepted_at from platform.user_invite where id = $1`, [expired.id]))
        .rows[0]?.accepted_at,
    ).toBeNull();

    const emailConflictInvite = await createInvite(adminAToken, {
      email: staffA.email,
      roles: ["staff"],
    });
    const emailConflict = await acceptInvite(
      tokenFrom(emailConflictInvite),
      `email-conflict-${randomUUID().slice(0, 8)}`,
    );
    expect(emailConflict.statusCode).toBe(409);
    expect(
      (
        await pool.query(
          `select accepted_at from platform.user_invite where id = $1`,
          [emailConflictInvite.id],
        )
      ).rows[0]?.accepted_at,
    ).toBeNull();

    const usernameInvite = await createInvite(adminAToken);
    const usernameConflict = await acceptInvite(tokenFrom(usernameInvite), staffA.username);
    expect(usernameConflict.statusCode).toBe(409);
    const usernameInviteRow = await pool.query<{ accepted_at: Date | null }>(
      `select accepted_at from platform.user_invite where id = $1`,
      [usernameInvite.id],
    );
    expect(usernameInviteRow.rows[0]!.accepted_at).toBeNull();
    expect((await listInvites(adminAToken)).find((item) => item.id === usernameInvite.id)?.status).toBe(
      "PENDING",
    );
  });

  it("allows only one concurrent acceptance per invite", async () => {
    const invite = await createInvite(adminAToken, { roles: ["warehouse"] });
    const token = tokenFrom(invite);
    const [first, second] = await Promise.all([
      acceptInvite(token, `concurrent-a-${randomUUID().slice(0, 8)}`),
      acceptInvite(token, `concurrent-b-${randomUUID().slice(0, 8)}`),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 400]);

    const users = await pool.query<{ count: number }>(
      `select count(*)::int as count from platform.app_user where email = $1`,
      [invite.email],
    );
    expect(users.rows[0]!.count).toBe(1);
  });

  it("omits inviteUrl in production and rate limits accept-invite", async () => {
    const prodConfig = createTestConfig({
      nodeEnv: "production",
      defaultTenantId: tenantA,
      defaultTenantSlug: "invites",
    });
    const prodApp = createTestApp({ service });
    const prodCtx = createTestContext({
      db: pool,
      config: prodConfig,
      ports: { audit: new AuditService(pool) },
    });
    registerPlatformRoutes(prodApp, prodCtx, {
      rateLimiters: {
        register: new SlidingWindowRateLimiter({ limit: 1, windowMs: 60_000 }),
      },
    });
    await prodApp.ready();
    try {
      const created = await prodApp.inject({
        method: "POST",
        url: "/api/v1/platform/invites",
        headers: auth(adminAToken),
        payload: { email: `prod-${randomUUID().slice(0, 8)}@example.test`, roles: ["finance"] },
      });
      expect(created.statusCode).toBe(201);
      const body = created.json() as InviteItem;
      expect(body).not.toHaveProperty("inviteUrl");
      expect(body).not.toHaveProperty("token");
      expect(body).not.toHaveProperty("tokenHash");

      const invalid = { token: "invalid-token", username: "rate-limit-user", password: PASSWORD };
      const first = await prodApp.inject({
        method: "POST",
        url: "/api/v1/auth/accept-invite",
        remoteAddress: "198.51.100.90",
        payload: invalid,
      });
      expect(first.statusCode).toBe(400);
      const blocked = await prodApp.inject({
        method: "POST",
        url: "/api/v1/auth/accept-invite",
        remoteAddress: "198.51.100.90",
        payload: invalid,
      });
      expect(blocked.statusCode).toBe(403);
      expect(blocked.headers["retry-after"]).toBeDefined();
      const otherIp = await prodApp.inject({
        method: "POST",
        url: "/api/v1/auth/accept-invite",
        remoteAddress: "198.51.100.91",
        payload: invalid,
      });
      expect(otherIp.statusCode).toBe(400);
    } finally {
      await prodApp.close();
    }
  });

  it("validates invite tokens publicly without leaking details or auditing", async () => {
    const invite = await createInvite(adminAToken, { roles: ["staff", "driver"] });
    const token = tokenFrom(invite);
    const validate = (value: string) =>
      app.inject({
        method: "GET",
        url: `/api/v1/auth/invites/${encodeURIComponent(value)}/validate`,
      });

    const valid = await validate(token);
    expect(valid.statusCode).toBe(200);
    expect(valid.json()).toEqual({ valid: true });
    expect(valid.body).not.toContain(invite.email);
    expect(valid.body).not.toContain("staff");

    const padded = await validate(`  ${token}  `);
    expect(padded.statusCode).toBe(200);
    expect(padded.json()).toEqual({ valid: true });

    const altered = token === token.toUpperCase() ? token.toLowerCase() : token.toUpperCase();
    expect((await validate(altered)).json()).toEqual({ valid: false });
    expect((await validate("unknown-token-xyz")).json()).toEqual({ valid: false });
    expect((await validate("   ")).json()).toEqual({ valid: false });
    expect((await validate("x".repeat(501))).json()).toEqual({ valid: false });

    const revokedInvite = await createInvite(adminAToken);
    const revokedToken = tokenFrom(revokedInvite);
    await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/invites/${revokedInvite.id}`,
      headers: auth(adminAToken),
    });
    expect((await validate(revokedToken)).json()).toEqual({ valid: false });

    const expiredInvite = await createInvite(adminAToken);
    const expiredToken = tokenFrom(expiredInvite);
    await pool.query(
      `update platform.user_invite set expires_at = now() - interval '1 minute' where id = $1`,
      [expiredInvite.id],
    );
    expect((await validate(expiredToken)).json()).toEqual({ valid: false });

    const acceptedInvite = await createInvite(adminAToken);
    const acceptedToken = tokenFrom(acceptedInvite);
    const accepted = await acceptInvite(
      acceptedToken,
      `validated-${randomUUID().slice(0, 8)}`,
    );
    expect(accepted.statusCode).toBe(200);
    expect((await validate(acceptedToken)).json()).toEqual({ valid: false });

    const auditBefore = await pool.query<{ count: number }>(
      `select count(*)::int as count from platform.audit_log where tenant_id = $1`,
      [tenantA],
    );
    expect((await validate(token)).json()).toEqual({ valid: true });
    expect((await validate("still-unknown")).json()).toEqual({ valid: false });
    const auditAfter = await pool.query<{ count: number }>(
      `select count(*)::int as count from platform.audit_log where tenant_id = $1`,
      [tenantA],
    );
    expect(auditAfter.rows[0]!.count).toBe(auditBefore.rows[0]!.count);
  });

  it("rate limits invite validation with the registration limiter", async () => {
    const limitedApp = createTestApp({ service });
    const limitedCtx = createTestContext({
      db: pool,
      config,
      ports: { audit: new AuditService(pool) },
    });
    registerPlatformRoutes(limitedApp, limitedCtx, {
      rateLimiters: {
        register: new SlidingWindowRateLimiter({ limit: 1, windowMs: 60_000 }),
      },
    });
    await limitedApp.ready();
    try {
      const url = `/api/v1/auth/invites/${encodeURIComponent("unknown-token")}/validate`;
      const first = await limitedApp.inject({
        method: "GET",
        url,
        remoteAddress: "198.51.100.100",
      });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({ valid: false });
      const blocked = await limitedApp.inject({
        method: "GET",
        url,
        remoteAddress: "198.51.100.100",
      });
      expect(blocked.statusCode).toBe(403);
      expect(blocked.headers["retry-after"]).toBeDefined();
      const otherIp = await limitedApp.inject({
        method: "GET",
        url,
        remoteAddress: "198.51.100.101",
      });
      expect(otherIp.statusCode).toBe(200);
    } finally {
      await limitedApp.close();
    }
  });
});
