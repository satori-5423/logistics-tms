import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission } from "./http.ts";
import { invalidateTenantQuotaCache } from "./api-rate-limit.ts";

const TenantTargetQuery = z.object({
  tenantId: z.string().uuid().optional(),
});

const TenantQuotaInput = z.object({
  maxStorageBytes: z.number().int().min(0).nullable().optional(),
  max_storage_bytes: z.number().int().min(0).nullable().optional(),
  maxRequestsPerMinute: z.number().int().min(1).nullable().optional(),
  max_requests_per_minute: z.number().int().min(1).nullable().optional(),
  tenantId: z.string().uuid().optional(),
});

interface TenantQuotaRow {
  tenant_id: string;
  max_storage_bytes: number | string | null;
  max_requests_per_minute: number | null;
  updated_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapQuota(row: TenantQuotaRow) {
  return {
    tenantId: String(row.tenant_id),
    maxStorageBytes: row.max_storage_bytes == null ? null : Number(row.max_storage_bytes),
    maxRequestsPerMinute:
      row.max_requests_per_minute == null ? null : Number(row.max_requests_per_minute),
    updatedAt: row.updated_at == null ? null : iso(row.updated_at),
  };
}

function pickValue(camel: number | null | undefined, snake: number | null | undefined): number | null {
  if (camel !== undefined) return camel;
  if (snake !== undefined) return snake;
  return null;
}

function assertOwnTenant(
  principalTenantId: string,
  ...requested: Array<string | undefined>
): void {
  for (const tenantId of requested) {
    if (tenantId && tenantId !== principalTenantId) {
      throw new AppError("FORBIDDEN", "cannot manage another tenant's quota");
    }
  }
}

/** Tenant storage and request quotas. Missing rows or null values are unlimited. */
export function registerTenantQuotaRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/platform/tenant-quota",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const query = parseQuery(TenantTargetQuery, request.query);
      assertOwnTenant(principal.tenantId, query.tenantId);
      const tenantId = principal.tenantId;

      const { rows } = await ctx.db.query<TenantQuotaRow>(
        `select tenant_id, max_storage_bytes, max_requests_per_minute, updated_at
           from platform.tenant_quota
          where tenant_id = $1`,
        [tenantId],
      );
      const row = rows[0];
      return row
        ? mapQuota(row)
        : {
            tenantId,
            maxStorageBytes: null,
            maxRequestsPerMinute: null,
            updatedAt: null,
          };
    },
  );

  app.put(
    "/api/v1/platform/tenant-quota",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const query = parseQuery(TenantTargetQuery, request.query);
      const input = parseBody(TenantQuotaInput, request.body);
      assertOwnTenant(principal.tenantId, query.tenantId, input.tenantId);
      const tenantId = principal.tenantId;

      const maxStorageBytes = pickValue(input.maxStorageBytes, input.max_storage_bytes);
      const maxRequestsPerMinute = pickValue(
        input.maxRequestsPerMinute,
        input.max_requests_per_minute,
      );

      const { rows } = await ctx.db.query<TenantQuotaRow>(
        `insert into platform.tenant_quota
           (tenant_id, max_storage_bytes, max_requests_per_minute, updated_at)
         values ($1, $2, $3, now())
         on conflict (tenant_id) do update
           set max_storage_bytes = excluded.max_storage_bytes,
               max_requests_per_minute = excluded.max_requests_per_minute,
               updated_at = now()
         returning tenant_id, max_storage_bytes, max_requests_per_minute, updated_at`,
        [tenantId, maxStorageBytes, maxRequestsPerMinute],
      );
      invalidateTenantQuotaCache(tenantId);

      const quota = mapQuota(rows[0]!);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "tenant_quota.update",
        entity: "tenant",
        entityId: tenantId,
        data: quota,
      });
      return quota;
    },
  );
}
