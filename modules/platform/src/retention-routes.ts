import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db, ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requirePermission } from "./http.ts";
import { withTransaction } from "./tx.ts";

export const RETENTION_ENTITIES = [
  "audit_logs",
  "notifications",
  "outbox",
  "dispatch_messages",
  "support_tickets",
  "webhook_deliveries",
] as const;
export type RetentionEntity = (typeof RETENTION_ENTITIES)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

const PolicyParams = z.object({ entity: z.enum(RETENTION_ENTITIES) });
const PolicyInput = z.object({
  retainDays: z.number().int().min(1).max(36500),
});

const RunInput = z.object({
  dryRun: z.boolean().optional(),
});

interface PolicyRow {
  entity: string;
  retain_days: number;
  updated_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapPolicy(row: PolicyRow) {
  return {
    entity: String(row.entity),
    retainDays: Number(row.retain_days),
    updatedAt: iso(row.updated_at),
  };
}

function retentionTarget(entity: RetentionEntity): { from: string; where: string } {
  switch (entity) {
    case "audit_logs":
      return {
        from: "platform.audit_log",
        where: "tenant_id = $1 and created_at < $2",
      };
    case "notifications":
      return {
        from: "platform.notification",
        where: "tenant_id = $1 and created_at < $2",
      };
    case "outbox":
      return {
        from: "platform.outbox",
        where: "tenant_id = $1 and processed_at is not null and occurred_at < $2",
      };
    case "dispatch_messages":
      return {
        from: "platform.dispatch_message",
        where: "tenant_id = $1 and created_at < $2",
      };
    case "support_tickets":
      return {
        from: "platform.support_ticket",
        where: "tenant_id = $1 and updated_at < $2 and status in ('CLOSED', 'RESOLVED')",
      };
    case "webhook_deliveries":
      return {
        from: "platform.webhook_delivery",
        where:
          "created_at < $2 and subscription_id in (select id from platform.webhook_subscription where tenant_id = $1)",
      };
  }
}

async function loadPolicies(db: Db, tenantId: string) {
  const { rows } = await db.query<PolicyRow>(
    `select entity, retain_days, updated_at
       from platform.retention_policy
      where tenant_id = $1
      order by entity asc`,
    [tenantId],
  );
  return rows;
}

function cutoffFor(now: Date, retainDays: number): Date {
  return new Date(now.getTime() - retainDays * DAY_MS);
}

async function loadReportItems(db: Db, tenantId: string, now: Date, policies: PolicyRow[]) {
  const items = [];
  let total = 0;
  for (const policy of policies) {
    const entity = policy.entity as RetentionEntity;
    const target = retentionTarget(entity);
    const cutoff = cutoffFor(now, Number(policy.retain_days));
    const { rows } = await db.query<{ count: number | string }>(
      `select count(*)::int as count from ${target.from} where ${target.where}`,
      [tenantId, cutoff],
    );
    const count = Number(rows[0]?.count ?? 0);
    total += count;
    items.push({
      entity,
      retainDays: Number(policy.retain_days),
      cutoff: cutoff.toISOString(),
      count,
    });
  }
  return { items, total };
}

/** Tenant-scoped retention policy management, dry-run reports and cleanup. */
export function registerRetentionRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/platform/retention-policies",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const policies = await loadPolicies(ctx.db, principal.tenantId);
      return { items: policies.map(mapPolicy) };
    },
  );

  app.put(
    "/api/v1/platform/retention-policies/:entity",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = PolicyParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid retention entity", params.error.issues);
      }
      const input = parseBody(PolicyInput, request.body);
      const { rows } = await ctx.db.query<PolicyRow>(
        `insert into platform.retention_policy
           (tenant_id, entity, retain_days, updated_by, updated_at)
         values ($1, $2, $3, $4, now())
         on conflict (tenant_id, entity) do update
           set retain_days = excluded.retain_days,
               updated_by = excluded.updated_by,
               updated_at = now()
         returning entity, retain_days, updated_at`,
        [principal.tenantId, params.data.entity, input.retainDays, principal.userId],
      );
      const policy = mapPolicy(rows[0]!);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "retention_policy.update",
        entity: "retention_policy",
        entityId: policy.entity,
        data: { entity: policy.entity, retainDays: policy.retainDays },
      });
      return policy;
    },
  );

  app.get(
    "/api/v1/platform/retention/report",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const now = ctx.clock.now();
      const policies = await loadPolicies(ctx.db, principal.tenantId);
      const report = await loadReportItems(ctx.db, principal.tenantId, now, policies);
      return { generatedAt: now.toISOString(), ...report };
    },
  );

  app.post(
    "/api/v1/platform/retention/run",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const now = ctx.clock.now();
      const input =
        request.body == null
          ? { dryRun: true }
          : parseBody(RunInput, request.body);
      const dryRun = input.dryRun ?? true;
      const policies = await loadPolicies(ctx.db, principal.tenantId);
      const generatedAt = now.toISOString();

      if (dryRun) {
        const report = await loadReportItems(ctx.db, principal.tenantId, now, policies);
        const counts = Object.fromEntries(report.items.map((item) => [item.entity, item.count]));
        await ctx.ports.audit.record({
          tenantId: principal.tenantId,
          actorUserId: principal.userId,
          action: "retention.run",
          entity: "tenant",
          entityId: principal.tenantId,
          data: {
            dryRun: true,
            generatedAt,
            total: report.total,
            counts,
          },
        });
        return {
          dryRun: true,
          generatedAt,
          items: report.items,
          total: report.total,
        };
      }

      const items = await withTransaction(ctx.db, async (client) => {
        const results = [];
        for (const policy of policies) {
          const entity = policy.entity as RetentionEntity;
          const target = retentionTarget(entity);
          const cutoff = cutoffFor(now, Number(policy.retain_days));
          const { rowCount } = await client.query(
            `delete from ${target.from} where ${target.where}`,
            [principal.tenantId, cutoff],
          );
          results.push({
            entity,
            retainDays: Number(policy.retain_days),
            cutoff: cutoff.toISOString(),
            deleted: rowCount ?? 0,
          });
        }
        return results;
      });
      const totalDeleted = items.reduce((sum, item) => sum + item.deleted, 0);
      const counts = Object.fromEntries(items.map((item) => [item.entity, item.deleted]));
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "retention.run",
        entity: "tenant",
        entityId: principal.tenantId,
        data: {
          dryRun: false,
          generatedAt,
          totalDeleted,
          counts,
        },
      });
      return {
        dryRun: false,
        generatedAt,
        items,
        totalDeleted,
      };
    },
  );
}
