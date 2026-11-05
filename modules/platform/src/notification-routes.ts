import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requireAuth } from "./http.ts";
import { NOTIFICATION_TYPES } from "./notification-types.ts";

const NotificationIdParams = z.object({ id: z.string().uuid() });
const NotificationTypeParams = z.object({ type: z.enum(NOTIFICATION_TYPES) });
const NotificationPreferenceInput = z
  .object({
    in_app: z.boolean().optional(),
    inApp: z.boolean().optional(),
    email: z.boolean(),
  })
  .refine((value) => value.in_app !== undefined || value.inApp !== undefined, {
    message: "in_app is required",
    path: ["in_app"],
  });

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

  app.get(
    "/api/v1/notifications/preferences",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query(
        `select type, in_app, email
           from platform.notification_preference
          where user_id = $1`,
        [principal.userId],
      );
      const stored = new Map(rows.map((row) => [String(row["type"]), row]));
      return {
        items: NOTIFICATION_TYPES.map((type) => {
          const row = stored.get(type);
          return {
            type,
            in_app: row ? Boolean(row["in_app"]) : true,
            email: row ? Boolean(row["email"]) : true,
          };
        }),
      };
    },
  );

  app.put(
    "/api/v1/notifications/preferences/:type",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      const params = NotificationTypeParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid notification type", params.error.issues);
      }
      const input = parseBody(NotificationPreferenceInput, request.body);
      const inApp = input.in_app ?? input.inApp;
      if (inApp === undefined) {
        throw new AppError("VALIDATION_FAILED", "in_app is required");
      }
      const { rows } = await ctx.db.query(
        `insert into platform.notification_preference (user_id, type, in_app, email)
         values ($1, $2, $3, $4)
         on conflict (user_id, type) do update
           set in_app = excluded.in_app, email = excluded.email
         returning type, in_app, email`,
        [principal.userId, params.data.type, inApp, input.email],
      );
      const row = rows[0]!;
      return {
        type: String(row["type"]),
        in_app: Boolean(row["in_app"]),
        email: Boolean(row["email"]),
      };
    },
  );
}
