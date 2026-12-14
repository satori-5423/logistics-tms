import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { verifyPassword } from "./password.ts";
import {
  TEST_PASSWORD,
  createApiKeyFixture,
  createAuditLogFixture,
  createFeatureFlagFixture,
  createInviteFixture,
  createNotificationFixture,
  createTenantFixture,
  createUserFixture,
  uniqueSuffix,
} from "./test-factories.ts";
import {
  cleanupPlatformTenants,
  createTestPool,
  describeWithDb,
  preparePlatformDatabase,
} from "./test-support.ts";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

describeWithDb("platform test factories", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const globalFlagKey = `factory-global-${uniqueSuffix()}`;

  let pool: ReturnType<typeof createTestPool>;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
  });

  afterAll(async () => {
    await pool?.query(`delete from platform.feature_flag where key = $1`, [globalFlagKey]);
    await cleanupPlatformTenants(pool, [tenantId, otherTenantId]);
    await pool?.end();
  });

  it("creates tenants and users with roles, customer binding and overrides", async () => {
    const tenant = await createTenantFixture({
      db: pool,
      id: tenantId,
      slug: `factory-tenant-${uniqueSuffix()}`,
      name: "Factory Tenant",
      timezone: "UTC",
      currency: "USD",
      locale: "en",
      brandName: "Factory Brand",
      primaryColor: "#a1b2c3",
    });
    expect(tenant).toMatchObject({
      id: tenantId,
      name: "Factory Tenant",
      brandName: "Factory Brand",
      primaryColor: "#a1b2c3",
    });
    const storedTenant = await pool.query(
      `select id, slug, name, timezone, currency, locale, brand_name, primary_color
         from platform.tenant where id = $1`,
      [tenant.id],
    );
    expect(storedTenant.rows[0]).toMatchObject({
      name: "Factory Tenant",
      timezone: "UTC",
      currency: "USD",
      locale: "en",
      brand_name: "Factory Brand",
      primary_color: "#a1b2c3",
    });

    const customerId = randomUUID();
    const userId = randomUUID();
    const user = await createUserFixture({
      db: pool,
      tenantId: tenant.id,
      id: userId,
      username: `factory-user-${uniqueSuffix()}`,
      email: `factory-${uniqueSuffix()}@example.test`,
      displayName: "Factory User",
      roles: ["staff", "admin", "staff"],
      customerId,
      customerStatus: "active",
      customerAdmin: true,
    });
    expect(user).toMatchObject({
      id: userId,
      tenant_id: tenant.id,
      display_name: "Factory User",
      active: true,
      customer_id: customerId,
      customer_status: "active",
      roles: ["admin", "staff"],
    });
    expect(await verifyPassword(TEST_PASSWORD, user.password_hash)).toBe(true);

    const row = await pool.query(
      `select tenant_id, customer_id, customer_status, customer_admin
         from platform.app_user where id = $1`,
      [userId],
    );
    expect(row.rows[0]).toMatchObject({
      tenant_id: tenant.id,
      customer_id: customerId,
      customer_status: "active",
      customer_admin: true,
    });
    const roles = await pool.query<{ role: string }>(
      `select role from platform.user_role where user_id = $1 order by role`,
      [userId],
    );
    expect(roles.rows.map((entry) => entry.role)).toEqual(["admin", "staff"]);

    const firstDefault = await createUserFixture({ db: pool, tenantId: tenant.id });
    const secondDefault = await createUserFixture({ db: pool, tenantId: tenant.id });
    expect(firstDefault.username).not.toBe(secondDefault.username);
    expect(firstDefault.email).not.toBe(secondDefault.email);
  });

  it("creates API keys, invites, notifications, flags and audit rows", async () => {
    await createTenantFixture({ db: pool, id: otherTenantId });
    const user = await createUserFixture({ db: pool, tenantId });

    const token = `ltms_${uniqueSuffix()}_secret`;
    const key = await createApiKeyFixture({
      db: pool,
      tenantId,
      customerId: randomUUID(),
      name: "Factory Key",
      token,
      roles: ["customer"],
    });
    expect(key.secretHash).toBe(sha256(token));
    const storedKey = await pool.query(
      `select id, prefix, secret_hash, roles from platform.api_key where id = $1`,
      [key.id],
    );
    expect(storedKey.rows[0]).toMatchObject({
      id: key.id,
      prefix: key.prefix,
      secret_hash: sha256(token),
      roles: ["customer"],
    });

    const inviteToken = `invite-${uniqueSuffix()}`;
    const expiredInvite = await createInviteFixture({
      db: pool,
      tenantId,
      createdBy: user.id,
      email: `expired-${uniqueSuffix()}@example.test`,
      roles: ["staff", "driver"],
      token: inviteToken,
      expiresAt: new Date(Date.now() - 60_000),
      revokedAt: new Date(Date.now() - 30_000),
    });
    expect(expiredInvite.tokenHash).toBe(sha256(inviteToken));
    const storedInvite = await pool.query(
      `select token_hash, roles, expires_at, revoked_at from platform.user_invite where id = $1`,
      [expiredInvite.id],
    );
    expect(storedInvite.rows[0]).toMatchObject({
      token_hash: sha256(inviteToken),
      roles: ["staff", "driver"],
    });
    expect(new Date(String(storedInvite.rows[0]!.expires_at)).getTime()).toBeLessThan(Date.now());
    expect(storedInvite.rows[0]!.revoked_at).not.toBeNull();

    const defaultInvite = await createInviteFixture({
      db: pool,
      tenantId,
      createdBy: user.id,
    });
    expect(defaultInvite.token).toBeTruthy();
    expect(defaultInvite.tokenHash).toBe(sha256(defaultInvite.token!));

    const notification = await createNotificationFixture({
      db: pool,
      tenantId,
      userId: user.id,
      type: "factory.notice",
      title: "Factory notice",
    });
    expect(notification.userId).toBe(user.id);
    const storedNotification = await pool.query(
      `select type, title, body from platform.notification where id = $1`,
      [notification.id],
    );
    expect(storedNotification.rows[0]).toMatchObject({
      type: "factory.notice",
      title: "Factory notice",
      body: notification.body,
    });

    const tenantFlag = await createFeatureFlagFixture({
      db: pool,
      tenantId,
      key: `factory-flag-${uniqueSuffix()}`,
      enabled: true,
      description: "tenant flag",
    });
    const globalFlag = await createFeatureFlagFixture({
      db: pool,
      key: globalFlagKey,
      enabled: false,
      description: "global flag",
    });
    expect(tenantFlag.tenantId).toBe(tenantId);
    expect(globalFlag.tenantId).toBeNull();
    const flags = await pool.query(
      `select id, tenant_id, key, enabled from platform.feature_flag
        where id = any($1::uuid[]) order by key`,
      [[tenantFlag.id, globalFlag.id]],
    );
    expect(flags.rows).toHaveLength(2);
    expect(flags.rows.find((row) => row["id"] === globalFlag.id)).toMatchObject({
      tenant_id: null,
      key: globalFlagKey,
      enabled: false,
    });

    const audit = await createAuditLogFixture({
      db: pool,
      tenantId,
      actorUserId: user.id,
      action: "factory.audit",
      entity: "thing",
      entityId: "42",
      data: { nested: true },
    });
    const storedAudit = await pool.query(
      `select tenant_id, actor_user_id, action, entity, entity_id, data
         from platform.audit_log where id = $1`,
      [audit.id],
    );
    expect(storedAudit.rows[0]).toMatchObject({
      tenant_id: tenantId,
      actor_user_id: user.id,
      action: "factory.audit",
      entity: "thing",
      entity_id: "42",
      data: { nested: true },
    });

    const client = await pool.connect();
    try {
      const clientNotification = await createNotificationFixture({
        db: client,
        tenantId: otherTenantId,
        userId: user.id,
        body: `client-${uniqueSuffix()}`,
      });
      expect(clientNotification.tenantId).toBe(otherTenantId);
    } finally {
      client.release();
    }
  });
});
