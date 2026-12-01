import type { FastifyInstance } from "fastify";
import type { Db, ModuleContext } from "@logistics/contracts";
import { principalOf, requirePermission } from "./http.ts";

export interface HealthRouteOptions {
  uptimeSeconds?: () => number;
}

interface OutboxHealth {
  pending: number | null;
  oldestAgeSeconds: number | null;
}

interface StorageHealth {
  usedBytes: number | null;
  fileCount: number | null;
}

/** Admin health report with database, outbox and storage state. */
export function registerHealthRoutes(
  app: FastifyInstance,
  ctx: ModuleContext,
  options: HealthRouteOptions = {},
): void {
  const uptime = options.uptimeSeconds ?? (() => process.uptime());

  app.get(
    "/api/v1/platform/health",
    { preHandler: [requirePermission("platform:admin")] },
    async (request, reply) => {
      const tenantId = principalOf(request).tenantId;
      const started = performance.now();
      let databaseOk = false;
      try {
        await ctx.db.query("select 1");
        databaseOk = true;
      } catch {
        databaseOk = false;
      }
      const latencyMs = Math.max(0, performance.now() - started);

      if (!databaseOk) {
        reply.code(503);
        return {
          status: "unhealthy",
          database: { ok: false, latencyMs },
          outbox: { pending: null, oldestAgeSeconds: null },
          storage: { usedBytes: null, fileCount: null },
          uptimeSeconds: uptime(),
          issues: ["database"],
        };
      }

      const issues: string[] = [];
      let outbox: OutboxHealth = { pending: 0, oldestAgeSeconds: 0 };
      try {
        outbox = await loadOutboxHealth(ctx.db, tenantId);
        if ((outbox.pending ?? 0) > 0) issues.push("outbox");
      } catch {
        outbox = { pending: null, oldestAgeSeconds: null };
        issues.push("outbox");
      }

      let storage: StorageHealth = { usedBytes: 0, fileCount: 0 };
      try {
        storage = await loadStorageHealth(ctx.db, tenantId);
      } catch {
        storage = { usedBytes: null, fileCount: null };
        issues.push("storage");
      }

      return {
        status: issues.length > 0 ? "degraded" : "ok",
        database: { ok: true, latencyMs },
        outbox,
        storage,
        uptimeSeconds: uptime(),
        issues,
      };
    },
  );
}

async function loadOutboxHealth(db: Db, tenantId: string): Promise<OutboxHealth> {
  const { rows } = await db.query<{ pending: number | string; oldest_age_seconds: number | string }>(
    `select count(*)::int as pending,
            coalesce(extract(epoch from (now() - min(occurred_at))), 0)::bigint as oldest_age_seconds
       from platform.outbox
      where processed_at is null and tenant_id = $1`,
    [tenantId],
  );
  const row = rows[0];
  return {
    pending: Number(row?.["pending"] ?? 0),
    oldestAgeSeconds: Number(row?.["oldest_age_seconds"] ?? 0),
  };
}

async function loadStorageHealth(db: Db, tenantId: string): Promise<StorageHealth> {
  const { rows } = await db.query<{ used_bytes: number | string; file_count: number | string }>(
    `select coalesce(sum(size_bytes), 0)::bigint as used_bytes,
            count(*)::int as file_count
       from platform.file_object
      where tenant_id = $1`,
    [tenantId],
  );
  const row = rows[0];
  return {
    usedBytes: Number(row?.["used_bytes"] ?? 0),
    fileCount: Number(row?.["file_count"] ?? 0),
  };
}
