import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db, ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requirePermission } from "./http.ts";
import { withTransaction } from "./tx.ts";
import {
  executeTenantDeletion,
  previewTenantDeletion,
  type TenantDeletionTableCount,
} from "./tenant-deletion.ts";

const STATUSES = ["PENDING", "APPROVED", "REJECTED", "COMPLETED"] as const;

const RequestParams = z.object({ id: z.string().uuid() });

const CreateInput = z.object({
  reason: z.string().trim().min(1).max(500),
});

const ListQuery = z.object({
  status: z.enum(STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const ReviewInput = z
  .object({
    decision: z.string().trim().min(1).max(32).optional(),
    approve: z.boolean().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    reviewNote: z.string().trim().max(500).nullable().optional(),
  })
  .refine((value) => value.decision !== undefined || value.approve !== undefined, {
    message: "decision is required",
  });

interface DeletionRequestRow {
  id: string;
  tenant_id: string;
  status: string;
  reason: string;
  requested_by: string;
  requested_at: Date | string;
  reviewed_by: string | null;
  reviewed_at: Date | string | null;
  review_note: string | null;
  result: {
    totalRows: number;
    tables: TenantDeletionTableCount[];
    deletedAt: string;
  } | null;
}

interface DeletionRequestResult {
  totalRows: number;
  tables: TenantDeletionTableCount[];
  deletedAt: string;
}

const REQUEST_COLUMNS = `id, tenant_id, status, reason, requested_by, requested_at,
  reviewed_by, reviewed_at, review_note, result`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapRequest(row: DeletionRequestRow) {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    status: String(row.status),
    reason: String(row.reason),
    requestedBy: String(row.requested_by),
    requestedAt: iso(row.requested_at),
    reviewedBy: row.reviewed_by == null ? null : String(row.reviewed_by),
    reviewedAt: row.reviewed_at == null ? null : iso(row.reviewed_at),
    reviewNote: row.review_note == null ? null : String(row.review_note),
    result: row.result ?? null,
  };
}

function parseParams(params: unknown): { id: string } {
  const parsed = RequestParams.safeParse(params);
  if (!parsed.success) {
    throw new AppError("VALIDATION_FAILED", "invalid tenant deletion request id", parsed.error.issues);
  }
  return parsed.data;
}

function normalizeDecision(
  input: z.infer<typeof ReviewInput>,
): "APPROVED" | "REJECTED" {
  const raw = input.decision?.trim().toUpperCase();
  if (input.approve !== undefined) {
    const fromDecision =
      raw === undefined
        ? null
        : ["APPROVE", "APPROVED"].includes(raw)
          ? "APPROVED"
          : ["REJECT", "REJECTED"].includes(raw)
            ? "REJECTED"
            : null;
    if (raw !== undefined && fromDecision === null) {
      throw new AppError("VALIDATION_FAILED", "decision must be APPROVE or REJECT");
    }
    const fromApprove = input.approve ? "APPROVED" : "REJECTED";
    if (fromDecision !== null && fromDecision !== fromApprove) {
      throw new AppError("VALIDATION_FAILED", "conflicting review decision");
    }
    return fromApprove;
  }
  if (raw !== undefined && ["APPROVE", "APPROVED"].includes(raw)) return "APPROVED";
  if (raw !== undefined && ["REJECT", "REJECTED"].includes(raw)) return "REJECTED";
  throw new AppError("VALIDATION_FAILED", "decision must be APPROVE or REJECT");
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "23505"
  );
}

async function findRequest(db: Db, tenantId: string, id: string): Promise<DeletionRequestRow | null> {
  const { rows } = await db.query<DeletionRequestRow>(
    `select ${REQUEST_COLUMNS}
       from platform.tenant_deletion_request
      where tenant_id = $1 and id = $2`,
    [tenantId, id],
  );
  return rows[0] ?? null;
}

async function findRequestForUpdate(
  db: Db,
  tenantId: string,
  id: string,
): Promise<DeletionRequestRow | null> {
  const { rows } = await db.query<DeletionRequestRow>(
    `select ${REQUEST_COLUMNS}
       from platform.tenant_deletion_request
      where tenant_id = $1 and id = $2
      for update`,
    [tenantId, id],
  );
  return rows[0] ?? null;
}

/** Dual-control tenant deletion workflow with dry-run preview and execution. */
export function registerTenantDeletionRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.post(
    "/api/v1/platform/tenant-deletion-requests",
    { preHandler: [requirePermission("platform:admin")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const input = parseBody(CreateInput, request.body);
      const id = randomUUID();
      let row: DeletionRequestRow;
      try {
        const { rows } = await ctx.db.query<DeletionRequestRow>(
          `insert into platform.tenant_deletion_request
             (id, tenant_id, status, reason, requested_by)
           values ($1, $2, 'PENDING', $3, $4)
           returning ${REQUEST_COLUMNS}`,
          [id, principal.tenantId, input.reason, principal.userId],
        );
        row = rows[0]!;
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError("CONFLICT", "an active tenant deletion request already exists");
        }
        throw error;
      }
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "tenant.deletion.request",
        entity: "tenant_deletion_request",
        entityId: row.id,
        data: { tenantId: principal.tenantId, reason: row.reason, status: row.status },
      });
      reply.code(201);
      return mapRequest(row);
    },
  );

  app.get(
    "/api/v1/platform/tenant-deletion-requests",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const query = parseQuery(ListQuery, request.query);
      const { rows } = await ctx.db.query<DeletionRequestRow>(
        `select ${REQUEST_COLUMNS}
           from platform.tenant_deletion_request
          where tenant_id = $1
            and ($2::text is null or status = $2)
          order by requested_at desc, id desc
          limit $3`,
        [principal.tenantId, query.status ?? null, query.limit ?? 100],
      );
      return { items: rows.map(mapRequest) };
    },
  );

  app.get(
    "/api/v1/platform/tenant-deletion-requests/:id",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const { id } = parseParams(request.params);
      const row = await findRequest(ctx.db, principal.tenantId, id);
      if (!row) throw new AppError("NOT_FOUND", "tenant deletion request not found");
      return mapRequest(row);
    },
  );

  app.post(
    "/api/v1/platform/tenant-deletion-requests/:id/review",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const { id } = parseParams(request.params);
      const input = parseBody(ReviewInput, request.body);
      const decision = normalizeDecision(input);
      const note = input.note ?? input.reviewNote ?? null;

      const reviewed = await withTransaction(ctx.db, async (client) => {
        const existing = await findRequestForUpdate(client, principal.tenantId, id);
        if (!existing) throw new AppError("NOT_FOUND", "tenant deletion request not found");
        if (existing.requested_by === principal.userId) {
          throw new AppError("FORBIDDEN", "a second platform admin must review the request");
        }
        if (existing.status !== "PENDING") {
          throw new AppError("CONFLICT", "tenant deletion request is not pending");
        }
        const { rows } = await client.query<DeletionRequestRow>(
          `update platform.tenant_deletion_request
              set status = $3, reviewed_by = $4, reviewed_at = now(), review_note = $5
            where tenant_id = $1 and id = $2 and status = 'PENDING'
            returning ${REQUEST_COLUMNS}`,
          [principal.tenantId, id, decision, principal.userId, note],
        );
        const row = rows[0];
        if (!row) throw new AppError("CONFLICT", "tenant deletion request is not pending");
        return row;
      });

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action:
          decision === "APPROVED" ? "tenant.deletion.approve" : "tenant.deletion.reject",
        entity: "tenant_deletion_request",
        entityId: id,
        data: { tenantId: principal.tenantId, status: decision, note },
      });
      return mapRequest(reviewed);
    },
  );

  app.post(
    "/api/v1/platform/tenant-deletion-requests/:id/preview",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const { id } = parseParams(request.params);
      const row = await findRequest(ctx.db, principal.tenantId, id);
      if (!row) throw new AppError("NOT_FOUND", "tenant deletion request not found");
      const preview = await previewTenantDeletion(ctx.db, principal.tenantId);
      return {
        requestId: id,
        tenantId: principal.tenantId,
        status: row.status,
        dryRun: true,
        ...preview,
      };
    },
  );

  app.post(
    "/api/v1/platform/tenant-deletion-requests/:id/execute",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const { id } = parseParams(request.params);
      const deletedAt = ctx.clock.now().toISOString();

      const completed = await withTransaction(ctx.db, async (client) => {
        const existing = await findRequestForUpdate(client, principal.tenantId, id);
        if (!existing) throw new AppError("NOT_FOUND", "tenant deletion request not found");
        if (existing.status !== "APPROVED") {
          throw new AppError("CONFLICT", "tenant deletion request is not approved");
        }
        const summary = await executeTenantDeletion(client, principal.tenantId);
        const result: DeletionRequestResult = {
          totalRows: summary.totalRows,
          tables: summary.tables,
          deletedAt,
        };
        const { rows } = await client.query<DeletionRequestRow>(
          `update platform.tenant_deletion_request
              set status = 'COMPLETED', result = $3::jsonb
            where tenant_id = $1 and id = $2 and status = 'APPROVED'
            returning ${REQUEST_COLUMNS}`,
          [principal.tenantId, id, JSON.stringify(result)],
        );
        const row = rows[0];
        if (!row) throw new AppError("CONFLICT", "tenant deletion request is not approved");
        return row;
      });

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "tenant.deletion.execute",
        entity: "tenant_deletion_request",
        entityId: id,
        data: {
          tenantId: principal.tenantId,
          totalRows: completed.result?.totalRows ?? 0,
          tables: completed.result?.tables ?? [],
          deletedAt,
        },
      });
      return mapRequest(completed);
    },
  );
}
