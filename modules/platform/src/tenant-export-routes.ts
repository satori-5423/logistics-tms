import type { FastifyInstance } from "fastify";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { principalOf, requirePermission } from "./http.ts";
import { mapInvite, type InviteRow } from "./invite-routes.ts";

const AUDIT_LOG_EXPORT_LIMIT = 5_000;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
}

interface UserRow {
  id: string;
  username: string;
  email: string;
  active: boolean;
  customer_id: string | null;
  customer_status: string;
  roles: string;
  created_at: Date | string;
}

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  customer_id: string | null;
  roles: string[];
  created_at: Date | string;
  last_used_at: Date | string | null;
  revoked_at: Date | string | null;
}

interface FeatureFlagRow {
  key: string;
  enabled: boolean;
  description: string | null;
  updated_at: Date | string;
}

interface TenantQuotaRow {
  tenant_id: string;
  max_storage_bytes: number | string | null;
  max_requests_per_minute: number | null;
  updated_at: Date | string | null;
}

interface AuditLogRow {
  id: string;
  actor_user_id: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  data: unknown;
  created_at: Date | string;
}

function mapQuota(tenantId: string, row: TenantQuotaRow | undefined) {
  if (!row) {
    return {
      tenantId,
      maxStorageBytes: null,
      maxRequestsPerMinute: null,
      updatedAt: null,
    };
  }
  return {
    tenantId: String(row.tenant_id),
    maxStorageBytes: row.max_storage_bytes == null ? null : Number(row.max_storage_bytes),
    maxRequestsPerMinute:
      row.max_requests_per_minute == null ? null : Number(row.max_requests_per_minute),
    updatedAt: row.updated_at == null ? null : iso(row.updated_at),
  };
}

/** Tenant data archive for compliance export (platform metadata only). */
export function registerTenantExportRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/platform/tenants/current/export",
    { preHandler: [requirePermission("platform:admin")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const tenantId = principal.tenantId;
      const exportedAt = ctx.clock.now().toISOString();

      const { rows: tenantRows } = await ctx.db.query<TenantRow>(
        `select id, slug, name, timezone, currency, locale
           from platform.tenant
          where id = $1`,
        [tenantId],
      );
      const tenant = tenantRows[0];
      if (!tenant) throw new AppError("NOT_FOUND", "tenant not found");

      const [
        usersResult,
        invitesResult,
        apiKeysResult,
        flagsResult,
        quotaResult,
        auditResult,
      ] = await Promise.all([
        ctx.db.query<UserRow>(
          `select u.id, u.username, u.email, u.active, u.customer_id, u.customer_status,
                  u.created_at,
                  coalesce(string_agg(r.role, ',' order by r.role), '') as roles
             from platform.app_user u
             left join platform.user_role r on r.user_id = u.id
            where u.tenant_id = $1
            group by u.id
            order by u.created_at asc, u.id asc`,
          [tenantId],
        ),
        ctx.db.query<InviteRow>(
          `select id, tenant_id, email, roles, expires_at, accepted_at, revoked_at, created_at
             from platform.user_invite
            where tenant_id = $1
            order by created_at desc, id desc`,
          [tenantId],
        ),
        ctx.db.query<ApiKeyRow>(
          `select id, name, prefix, customer_id, roles, created_at, last_used_at, revoked_at
             from platform.api_key
            where tenant_id = $1
            order by created_at desc, id desc`,
          [tenantId],
        ),
        ctx.db.query<FeatureFlagRow>(
          `select key, enabled, description, updated_at
             from platform.feature_flag
            where tenant_id = $1
            order by key asc`,
          [tenantId],
        ),
        ctx.db.query<TenantQuotaRow>(
          `select tenant_id, max_storage_bytes, max_requests_per_minute, updated_at
             from platform.tenant_quota
            where tenant_id = $1`,
          [tenantId],
        ),
        ctx.db.query<AuditLogRow>(
          `select id, actor_user_id, action, entity, entity_id, data, created_at
             from platform.audit_log
            where tenant_id = $1
            order by created_at desc, id desc
            limit $2`,
          [tenantId, AUDIT_LOG_EXPORT_LIMIT],
        ),
      ]);

      const now = ctx.clock.now();
      const archive = {
        version: 1,
        exportedAt,
        tenant: {
          id: String(tenant.id),
          slug: String(tenant.slug),
          name: String(tenant.name),
          timezone: String(tenant.timezone),
          currency: String(tenant.currency),
          locale: String(tenant.locale),
        },
        users: usersResult.rows.map((row) => ({
          id: String(row.id),
          username: String(row.username),
          email: String(row.email),
          active: Boolean(row.active),
          customerId: row.customer_id == null ? null : String(row.customer_id),
          customerStatus: String(row.customer_status),
          roles: String(row.roles ?? "")
            .split(",")
            .filter(Boolean),
          createdAt: iso(row.created_at),
        })),
        invites: invitesResult.rows.map((row) => mapInvite(row, now)),
        apiKeys: apiKeysResult.rows.map((row) => ({
          id: String(row.id),
          name: String(row.name),
          prefix: String(row.prefix),
          customerId: row.customer_id == null ? null : String(row.customer_id),
          roles: Array.isArray(row.roles) ? row.roles.map(String) : [],
          createdAt: iso(row.created_at),
          lastUsedAt: row.last_used_at == null ? null : iso(row.last_used_at),
          revokedAt: row.revoked_at == null ? null : iso(row.revoked_at),
        })),
        featureFlags: flagsResult.rows.map((row) => ({
          key: String(row.key),
          enabled: Boolean(row.enabled),
          description: row.description == null ? null : String(row.description),
          updatedAt: iso(row.updated_at),
        })),
        tenantQuota: mapQuota(tenantId, quotaResult.rows[0]),
        auditLogs: auditResult.rows.map((row) => ({
          id: String(row.id),
          actorUserId: row.actor_user_id == null ? null : String(row.actor_user_id),
          action: String(row.action),
          entity: String(row.entity),
          entityId: row.entity_id == null ? null : String(row.entity_id),
          data: row.data,
          createdAt: iso(row.created_at),
        })),
      };

      await ctx.ports.audit.record({
        tenantId,
        actorUserId: principal.userId,
        action: "tenant.export",
        entity: "tenant",
        entityId: tenantId,
        data: {
          exportedAt,
          counts: {
            users: archive.users.length,
            invites: archive.invites.length,
            apiKeys: archive.apiKeys.length,
            featureFlags: archive.featureFlags.length,
            auditLogs: archive.auditLogs.length,
          },
        },
      });

      reply.header("content-type", "application/json; charset=utf-8");
      reply.header(
        "content-disposition",
        `attachment; filename="tenant-export-${String(tenant.slug)}.json"`,
      );
      return reply.send(JSON.stringify(archive));
    },
  );
}
