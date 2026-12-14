import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Db, Role } from "@logistics/contracts";
import type { InviteRole } from "./invite-routes.ts";
import { hashPassword } from "./password.ts";
import type { UserRow } from "./service.ts";

/**
 * Test-only fixture factories for platform tables.
 *
 * These helpers insert rows directly through a Db (Pool, Client or transaction
 * client) so tests can seed deterministic or randomly unique data without
 * duplicating SQL. Production code must not import this module.
 */

export const TEST_PASSWORD = "Secret#2026";

export function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export interface TenantFixture {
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
  createdAt: Date;
}

export interface CreateTenantFixtureInput {
  db: Db;
  id?: string;
  suffix?: string;
  slug?: string;
  name?: string;
  timezone?: string;
  currency?: string;
  locale?: string;
  brandName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  supportNote?: string | null;
  createdAt?: Date;
}

export async function createTenantFixture(
  input: CreateTenantFixtureInput,
): Promise<TenantFixture> {
  const suffix = input.suffix ?? uniqueSuffix();
  const fixture: TenantFixture = {
    id: input.id ?? randomUUID(),
    slug: input.slug ?? `test-tenant-${suffix}`,
    name: input.name ?? `Test Tenant ${suffix}`,
    timezone: input.timezone ?? "Asia/Shanghai",
    currency: input.currency ?? "CNY",
    locale: input.locale ?? "zh-CN",
    brandName: input.brandName ?? null,
    logoUrl: input.logoUrl ?? null,
    primaryColor: input.primaryColor ?? null,
    supportNote: input.supportNote ?? null,
    createdAt: input.createdAt ?? new Date(),
  };
  await input.db.query(
    `insert into platform.tenant
       (id, slug, name, timezone, currency, locale,
        brand_name, logo_url, primary_color, support_note, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      fixture.id,
      fixture.slug,
      fixture.name,
      fixture.timezone,
      fixture.currency,
      fixture.locale,
      fixture.brandName,
      fixture.logoUrl,
      fixture.primaryColor,
      fixture.supportNote,
      fixture.createdAt,
    ],
  );
  return fixture;
}

export interface CreateUserFixtureInput {
  db: Db;
  tenantId: string;
  id?: string;
  suffix?: string;
  username?: string;
  email?: string;
  password?: string;
  passwordHash?: string;
  displayName?: string | null;
  active?: boolean;
  customerId?: string | null;
  customerStatus?: "none" | "pending" | "active";
  customerAdmin?: boolean;
  roles?: Role[];
  failedAttempts?: number;
  lockedUntil?: Date | null;
  totpSecret?: string | null;
  totpEnabled?: boolean;
}

export async function createUserFixture(input: CreateUserFixtureInput): Promise<UserRow> {
  const suffix = input.suffix ?? uniqueSuffix();
  const id = input.id ?? randomUUID();
  const roles: Role[] = [...new Set(input.roles ?? (["staff"] as Role[]))].sort();
  const passwordHash =
    input.passwordHash ?? (await hashPassword(input.password ?? TEST_PASSWORD));
  const user: UserRow = {
    id,
    tenant_id: input.tenantId,
    username: input.username ?? `user-${suffix}`,
    email: input.email ?? `user-${suffix}@example.test`,
    password_hash: passwordHash,
    display_name: input.displayName ?? null,
    active: input.active ?? true,
    customer_id: input.customerId ?? null,
    customer_status: input.customerStatus ?? "none",
    failed_attempts: input.failedAttempts ?? 0,
    locked_until: input.lockedUntil ?? null,
    totp_secret: input.totpSecret ?? null,
    totp_enabled: input.totpEnabled ?? false,
    roles,
  };
  await input.db.query(
    `insert into platform.app_user
       (id, tenant_id, username, email, password_hash, display_name, active,
        customer_id, customer_status, failed_attempts, locked_until,
        totp_secret, totp_enabled, customer_admin)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      user.id,
      user.tenant_id,
      user.username,
      user.email,
      user.password_hash,
      user.display_name,
      user.active,
      user.customer_id,
      user.customer_status,
      user.failed_attempts,
      user.locked_until,
      user.totp_secret,
      user.totp_enabled,
      input.customerAdmin ?? false,
    ],
  );
  for (const role of roles) {
    await input.db.query(`insert into platform.user_role (user_id, role) values ($1, $2)`, [
      id,
      role,
    ]);
  }
  return user;
}

export interface ApiKeyFixture {
  id: string;
  tenantId: string;
  customerId: string | null;
  name: string;
  prefix: string;
  secretHash: string;
  roles: Role[];
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  token: string | null;
}

export interface CreateApiKeyFixtureInput {
  db: Db;
  tenantId: string;
  id?: string;
  suffix?: string;
  customerId?: string | null;
  name?: string;
  prefix?: string;
  token?: string;
  secretHash?: string;
  roles?: Role[];
  createdAt?: Date;
  lastUsedAt?: Date | null;
  revokedAt?: Date | null;
}

export async function createApiKeyFixture(
  input: CreateApiKeyFixtureInput,
): Promise<ApiKeyFixture> {
  const suffix = input.suffix ?? uniqueSuffix();
  const id = input.id ?? randomUUID();
  const token = input.token ?? null;
  const secretHash = input.secretHash ?? sha256(token ?? randomBytes(24).toString("hex"));
  const fixture: ApiKeyFixture = {
    id,
    tenantId: input.tenantId,
    customerId: input.customerId ?? null,
    name: input.name ?? `Test API Key ${suffix}`,
    prefix: input.prefix ?? `t${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    secretHash,
    roles: input.roles ?? ["customer"],
    createdAt: input.createdAt ?? new Date(),
    lastUsedAt: input.lastUsedAt ?? null,
    revokedAt: input.revokedAt ?? null,
    token,
  };
  await input.db.query(
    `insert into platform.api_key
       (id, tenant_id, customer_id, name, prefix, secret_hash, roles,
        created_at, last_used_at, revoked_at)
     values ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10)`,
    [
      fixture.id,
      fixture.tenantId,
      fixture.customerId,
      fixture.name,
      fixture.prefix,
      fixture.secretHash,
      fixture.roles,
      fixture.createdAt,
      fixture.lastUsedAt,
      fixture.revokedAt,
    ],
  );
  return fixture;
}

export interface InviteFixture {
  id: string;
  tenantId: string;
  email: string;
  roles: InviteRole[];
  tokenHash: string;
  token: string | null;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdBy: string;
  createdAt: Date;
}

export interface CreateInviteFixtureInput {
  db: Db;
  tenantId: string;
  createdBy: string;
  id?: string;
  suffix?: string;
  email?: string;
  roles?: InviteRole[];
  token?: string;
  tokenHash?: string;
  expiresAt?: Date;
  acceptedAt?: Date | null;
  revokedAt?: Date | null;
  createdAt?: Date;
}

export async function createInviteFixture(
  input: CreateInviteFixtureInput,
): Promise<InviteFixture> {
  const suffix = input.suffix ?? uniqueSuffix();
  const id = input.id ?? randomUUID();
  const token = input.token ?? (input.tokenHash ? null : randomBytes(24).toString("base64url"));
  const tokenHash = input.tokenHash ?? sha256(token!);
  const inviteRoles: InviteRole[] = [
    ...new Set(input.roles ?? (["staff"] as InviteRole[])),
  ];
  const fixture: InviteFixture = {
    id,
    tenantId: input.tenantId,
    email: input.email ?? `invite-${suffix}@example.test`,
    roles: inviteRoles,
    tokenHash,
    token,
    expiresAt: input.expiresAt ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    acceptedAt: input.acceptedAt ?? null,
    revokedAt: input.revokedAt ?? null,
    createdBy: input.createdBy,
    createdAt: input.createdAt ?? new Date(),
  };
  await input.db.query(
    `insert into platform.user_invite
       (id, tenant_id, email, roles, token_hash, expires_at, accepted_at,
        revoked_at, created_by, created_at)
     values ($1, $2, $3, $4::text[], $5, $6, $7, $8, $9, $10)`,
    [
      fixture.id,
      fixture.tenantId,
      fixture.email,
      fixture.roles,
      fixture.tokenHash,
      fixture.expiresAt,
      fixture.acceptedAt,
      fixture.revokedAt,
      fixture.createdBy,
      fixture.createdAt,
    ],
  );
  return fixture;
}

export interface NotificationFixture {
  id: string;
  tenantId: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  readAt: Date | null;
  createdAt: Date;
}

export interface CreateNotificationFixtureInput {
  db: Db;
  tenantId: string;
  userId: string;
  id?: string;
  suffix?: string;
  type?: string;
  title?: string;
  body?: string;
  readAt?: Date | null;
  createdAt?: Date;
}

export async function createNotificationFixture(
  input: CreateNotificationFixtureInput,
): Promise<NotificationFixture> {
  const suffix = input.suffix ?? uniqueSuffix();
  const fixture: NotificationFixture = {
    id: input.id ?? randomUUID(),
    tenantId: input.tenantId,
    userId: input.userId,
    type: input.type ?? "test.notification",
    title: input.title ?? "Test notification",
    body: input.body ?? `Notification ${suffix}`,
    readAt: input.readAt ?? null,
    createdAt: input.createdAt ?? new Date(),
  };
  await input.db.query(
    `insert into platform.notification
       (id, tenant_id, user_id, type, title, body, read_at, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      fixture.id,
      fixture.tenantId,
      fixture.userId,
      fixture.type,
      fixture.title,
      fixture.body,
      fixture.readAt,
      fixture.createdAt,
    ],
  );
  return fixture;
}

export interface FeatureFlagFixture {
  id: string;
  tenantId: string | null;
  key: string;
  enabled: boolean;
  description: string | null;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface CreateFeatureFlagFixtureInput {
  db: Db;
  tenantId?: string | null;
  id?: string;
  suffix?: string;
  key?: string;
  enabled?: boolean;
  description?: string | null;
  updatedBy?: string | null;
  updatedAt?: Date;
}

export async function createFeatureFlagFixture(
  input: CreateFeatureFlagFixtureInput,
): Promise<FeatureFlagFixture> {
  const suffix = input.suffix ?? uniqueSuffix();
  const fixture: FeatureFlagFixture = {
    id: input.id ?? randomUUID(),
    tenantId: input.tenantId ?? null,
    key: input.key ?? `flag-${suffix}`,
    enabled: input.enabled ?? false,
    description: input.description ?? null,
    updatedBy: input.updatedBy ?? null,
    updatedAt: input.updatedAt ?? new Date(),
  };
  await input.db.query(
    `insert into platform.feature_flag
       (id, tenant_id, key, enabled, description, updated_by, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      fixture.id,
      fixture.tenantId,
      fixture.key,
      fixture.enabled,
      fixture.description,
      fixture.updatedBy,
      fixture.updatedAt,
    ],
  );
  return fixture;
}

export interface AuditLogFixture {
  id: string;
  tenantId: string;
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  data: unknown;
  createdAt: Date;
}

export interface CreateAuditLogFixtureInput {
  db: Db;
  tenantId: string;
  id?: string;
  actorUserId?: string | null;
  action?: string;
  entity?: string;
  entityId?: string | null;
  data?: unknown;
  createdAt?: Date;
}

export async function createAuditLogFixture(
  input: CreateAuditLogFixtureInput,
): Promise<AuditLogFixture> {
  const fixture: AuditLogFixture = {
    id: input.id ?? randomUUID(),
    tenantId: input.tenantId,
    actorUserId: input.actorUserId ?? null,
    action: input.action ?? "test.action",
    entity: input.entity ?? "test",
    entityId: input.entityId ?? null,
    data: input.data ?? null,
    createdAt: input.createdAt ?? new Date(),
  };
  await input.db.query(
    `insert into platform.audit_log
       (id, tenant_id, actor_user_id, action, entity, entity_id, data, created_at)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      fixture.id,
      fixture.tenantId,
      fixture.actorUserId,
      fixture.action,
      fixture.entity,
      fixture.entityId,
      fixture.data === null ? null : JSON.stringify(fixture.data),
      fixture.createdAt,
    ],
  );
  return fixture;
}
