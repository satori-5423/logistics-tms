import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { principalOf, requireAuth } from "./http.ts";

const NotificationIdParams = z.object({ id: z.string().uuid() });

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function mapNotification(row: Record<string, unknown>) {
  return {
    id: String(row["id"]),
    type: String(row["type"]),
    title: String(row["title"]),
    body: String(row["body"]),
    readAt: row["read_at"] == null ? null : iso(row["read_at"]),
    createdAt: iso(row["created_at"]),
  };
}

/** Current-user in-app notification inbox. */
export function registerNotificationRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/notifications",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query(
        `select id, type, title, body, read_at, created_at
           from platform.notification
          where tenant_id = $1 and user_id = $2
          order by created_at desc, id desc
          limit 100`,
        [principal.tenantId, principal.userId],
      );
      return { items: rows.map(mapNotification) };
    },
  );

  app.patch(
    "/api/v1/notifications/:id/read",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const parsed = NotificationIdParams.safeParse(request.params);
      if (!parsed.success) {
        throw new AppError("VALIDATION_FAILED", "invalid notification id", parsed.error.issues);
      }
      const { rowCount } = await ctx.db.query(
        `update platform.notification
            set read_at = coalesce(read_at, now())
          where tenant_id = $1 and user_id = $2 and id = $3`,
        [principal.tenantId, principal.userId, parsed.data.id],
      );
      if (!rowCount) throw new AppError("NOT_FOUND", "notification not found");
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/notifications/read-all",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const { rowCount } = await ctx.db.query(
        `update platform.notification
            set read_at = now()
          where tenant_id = $1 and user_id = $2 and read_at is null`,
        [principal.tenantId, principal.userId],
      );
      return { ok: true, updated: rowCount ?? 0 };
    },
  );
}
