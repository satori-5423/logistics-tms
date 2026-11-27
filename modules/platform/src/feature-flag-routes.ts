import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requireAuth, requirePermission } from "./http.ts";

const FlagParams = z.object({
  key: z.string().trim().min(1).max(100),
});

const FlagInput = z.object({
  enabled: z.boolean(),
  description: z.string().trim().max(500).optional(),
  tenantId: z.string().uuid().optional(),
});

const FlagDeleteQuery = z.object({
  tenantId: z.string().uuid().optional(),
});

interface FeatureFlagRow {
  key: string;
  tenant_id: string | null;
  enabled: boolean;
  description: string | null;
  updated_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapFlag(row: FeatureFlagRow) {
  return {
    key: String(row.key),
    tenantId: row.tenant_id == null ? null : String(row.tenant_id),
    enabled: Boolean(row.enabled),
    description: row.description == null ? null : String(row.description),
    updatedAt: iso(row.updated_at),
  };
}

/**
 * Global flags are deployment configuration and are not writable over HTTP.
 * A tenant admin may only address its own tenant.
 */
function mutationTenantId(principalTenantId: string, requested: string | undefined): string {
  if (requested && requested !== principalTenantId) {
    throw new AppError("FORBIDDEN", "cannot manage another tenant's feature flags");
  }
  return principalTenantId;
}

function deleteTenantId(request: { query: unknown; body: unknown }): string | undefined {
  const query = FlagDeleteQuery.safeParse(request.query ?? {});
  if (!query.success) {
    throw new AppError("VALIDATION_FAILED", "invalid tenantId", query.error.issues);
  }
  if (query.data.tenantId) return query.data.tenantId;
  if (request.body && typeof request.body === "object") {
    const body = FlagDeleteQuery.safeParse(request.body);
    if (body.success && body.data.tenantId) return body.data.tenantId;
  }
  return undefined;
}

/** Feature flags with deployment-managed globals and per-tenant overrides. */
export function registerFeatureFlagRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/feature-flags",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query<FeatureFlagRow>(
        `select key, tenant_id, enabled, description, updated_at
           from platform.feature_flag
          where tenant_id is null or tenant_id = $1
          order by key asc`,
        [principal.tenantId],
      );
      const keys = new Set(rows.map((row) => row.key));
      const items = [...keys].sort().map((key) => {
        const global = rows.find((row) => row.key === key && row.tenant_id === null);
        const tenant = rows.find(
          (row) => row.key === key && row.tenant_id === principal.tenantId,
        );
        const effective = tenant ?? global;
        return {
          key,
          enabled: effective ? Boolean(effective.enabled) : false,
          description: effective?.description ?? null,
        };
      });
      return { items };
    },
  );

  app.put(
    "/api/v1/feature-flags/:key",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = FlagParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid feature flag key", params.error.issues);
      }
      const input = parseBody(FlagInput, request.body);
      const tenantId = mutationTenantId(principal.tenantId, input.tenantId);

      const { rows } = await ctx.db.query<FeatureFlagRow>(
        `insert into platform.feature_flag
           (id, tenant_id, key, enabled, description, updated_by, updated_at)
         values ($1, $2, $3, $4, $5, $6, now())
         on conflict (tenant_id, key) where tenant_id is not null
         do update set enabled = excluded.enabled,
                       description = excluded.description,
                       updated_by = excluded.updated_by,
                       updated_at = now()
         returning key, tenant_id, enabled, description, updated_at`,
        [
          randomUUID(),
          tenantId,
          params.data.key,
          input.enabled,
          input.description ?? null,
          principal.userId,
        ],
      );

      const flag = mapFlag(rows[0]!);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "feature_flag.set",
        entity: "feature_flag",
        entityId: flag.key,
        data: {
          key: flag.key,
          tenantId: flag.tenantId,
          enabled: flag.enabled,
          description: flag.description,
        },
      });
      return flag;
    },
  );

  app.delete(
    "/api/v1/feature-flags/:key",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = FlagParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid feature flag key", params.error.issues);
      }
      const tenantId = mutationTenantId(principal.tenantId, deleteTenantId(request));
      const { rowCount } = await ctx.db.query(
        `delete from platform.feature_flag
          where tenant_id = $1 and key = $2
          returning id`,
        [tenantId, params.data.key],
      );
      if (!rowCount) throw new AppError("NOT_FOUND", "feature flag not found");

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "feature_flag.delete",
        entity: "feature_flag",
        entityId: params.data.key,
        data: { key: params.data.key, tenantId },
      });
      return { ok: true };
    },
  );
}
