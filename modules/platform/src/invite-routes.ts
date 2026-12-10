import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { assertAuthRateLimit } from "./auth-rate-limit.ts";
import { parseBody, principalOf, requirePermission } from "./http.ts";
import { hashPassword } from "./password.ts";
import type { SlidingWindowRateLimiter } from "./rate-limit.ts";
import { withTransaction } from "./tx.ts";

export const INVITE_ROLES = ["staff", "warehouse", "finance", "admin", "driver"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

const InviteParams = z.object({ id: z.string().uuid() });

const CreateInviteInput = z.object({
  email: z
    .string()
    .trim()
    .max(200)
    .email()
    .transform((value) => value.toLowerCase()),
  roles: z
    .array(z.enum(INVITE_ROLES))
    .min(1)
    .max(INVITE_ROLES.length)
    .transform((values) => [...new Set(values)]),
});

const AcceptInviteInput = z.object({
  token: z.string().min(1).max(500),
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_.-]+$/, "username may only contain letters, digits, dot, dash and underscore"),
  password: z.string().min(8).max(200),
});

export interface InviteRow {
  id: string;
  tenant_id: string;
  email: string;
  roles: string[];
  expires_at: Date | string;
  accepted_at: Date | string | null;
  revoked_at: Date | string | null;
  created_at: Date | string;
}

interface AcceptedInvite {
  inviteId: string;
  tenantId: string;
  email: string;
  roles: string[];
  userId: string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function mapInvite(row: InviteRow, now: Date) {
  const expiresAt = row.expires_at instanceof Date ? row.expires_at : new Date(String(row.expires_at));
  const status =
    row.accepted_at != null
      ? "ACCEPTED"
      : row.revoked_at != null
        ? "REVOKED"
        : expiresAt.getTime() <= now.getTime()
          ? "EXPIRED"
          : "PENDING";
  return {
    id: String(row.id),
    email: String(row.email),
    roles: row.roles ?? [],
    status,
    expiresAt: iso(row.expires_at),
    createdAt: iso(row.created_at),
    acceptedAt: row.accepted_at == null ? null : iso(row.accepted_at),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export interface InviteRouteOptions {
  registerLimiter: SlidingWindowRateLimiter;
}

/** Admin invitation management plus the public accept-invite endpoint. */
export function registerInviteRoutes(
  app: FastifyInstance,
  ctx: ModuleContext,
  options: InviteRouteOptions,
): void {
  app.post(
    "/api/v1/platform/invites",
    { preHandler: [requirePermission("platform:admin")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const input = parseBody(CreateInviteInput, request.body);
      const token = randomBytes(32).toString("base64url");
      const tokenHash = hashInviteToken(token);
      const expiresAt = new Date(ctx.clock.now().getTime() + 7 * 24 * 60 * 60 * 1000);

      const { rows } = await ctx.db.query<InviteRow>(
        `insert into platform.user_invite
           (id, tenant_id, email, roles, token_hash, expires_at, created_by)
         values ($1, $2, $3, $4::text[], $5, $6, $7)
         returning id, email, roles, expires_at, accepted_at, revoked_at, created_at`,
        [
          randomUUID(),
          principal.tenantId,
          input.email,
          input.roles,
          tokenHash,
          expiresAt,
          principal.userId,
        ],
      );
      const invite = mapInvite(rows[0]!, ctx.clock.now());
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "invite.create",
        entity: "user_invite",
        entityId: invite.id,
        data: {
          email: invite.email,
          roles: invite.roles,
          expiresAt: invite.expiresAt,
        },
      });
      reply.code(201);
      return {
        ...invite,
        ...(ctx.config.nodeEnv !== "production"
          ? { inviteUrl: `/accept-invite?token=${encodeURIComponent(token)}` }
          : {}),
      };
    },
  );

  app.get(
    "/api/v1/platform/invites",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query<InviteRow>(
        `select id, email, roles, expires_at, accepted_at, revoked_at, created_at
           from platform.user_invite
          where tenant_id = $1
          order by created_at desc, id desc
          limit 100`,
        [principal.tenantId],
      );
      const now = ctx.clock.now();
      return { items: rows.map((row) => mapInvite(row, now)) };
    },
  );

  app.delete(
    "/api/v1/platform/invites/:id",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = InviteParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid invite id", params.error.issues);
      }

      const { rows } = await ctx.db.query<InviteRow>(
        `update platform.user_invite
            set revoked_at = now()
          where tenant_id = $1
            and id = $2
            and accepted_at is null
            and revoked_at is null
            and expires_at > now()
          returning id, email, roles, expires_at, accepted_at, revoked_at, created_at`,
        [principal.tenantId, params.data.id],
      );
      const invite = rows[0];
      if (!invite) {
        const existing = await ctx.db.query(
          `select 1 from platform.user_invite where tenant_id = $1 and id = $2`,
          [principal.tenantId, params.data.id],
        );
        if (existing.rowCount) throw new AppError("CONFLICT", "invite is not pending");
        throw new AppError("NOT_FOUND", "invite not found");
      }

      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "invite.revoke",
        entity: "user_invite",
        entityId: String(invite.id),
        data: { email: String(invite.email), roles: invite.roles ?? [] },
      });
      return { ok: true };
    },
  );

  app.get("/api/v1/auth/invites/*", async (request, reply) => {
    assertAuthRateLimit(request, reply, options.registerLimiter.check(request.ip), "registration");
    const wildcard = String((request.params as { "*"?: string })["*"] ?? "");
    const suffix = "/validate";
    if (!wildcard.endsWith(suffix)) {
      throw new AppError("NOT_FOUND", "not found");
    }
    const token = wildcard.slice(0, -suffix.length).trim();
    if (token.length < 1 || token.length > 500) {
      return { valid: false };
    }
    const { rowCount } = await ctx.db.query(
      `select 1
         from platform.user_invite
        where token_hash = $1
          and accepted_at is null
          and revoked_at is null
          and expires_at > now()`,
      [hashInviteToken(token)],
    );
    return { valid: Boolean(rowCount) };
  });

  app.post("/api/v1/auth/accept-invite", async (request, reply) => {
    assertAuthRateLimit(request, reply, options.registerLimiter.check(request.ip), "registration");
    const input = parseBody(AcceptInviteInput, request.body);
    const passwordHash = await hashPassword(input.password);
    const tokenHash = hashInviteToken(input.token);

    let accepted: AcceptedInvite;
    try {
      accepted = await withTransaction(ctx.db, async (client) => {
        const { rows } = await client.query<InviteRow>(
          `select id, tenant_id, email, roles, expires_at, accepted_at, revoked_at, created_at
             from platform.user_invite
            where token_hash = $1
              and accepted_at is null
              and revoked_at is null
              and expires_at > now()
            for update`,
          [tokenHash],
        );
        const invite = rows[0];
        if (!invite) {
          throw new AppError("VALIDATION_FAILED", "invalid or expired invite");
        }

        const userId = randomUUID();
        await client.query(
          `insert into platform.app_user
             (id, tenant_id, username, email, password_hash, customer_status)
           values ($1, $2, $3, $4, $5, 'none')`,
          [userId, invite.tenant_id, input.username, invite.email, passwordHash],
        );
        for (const role of invite.roles) {
          await client.query(
            `insert into platform.user_role (user_id, role) values ($1, $2)`,
            [userId, role],
          );
        }
        await client.query(
          `update platform.user_invite set accepted_at = now() where id = $1`,
          [invite.id],
        );
        return {
          inviteId: String(invite.id),
          tenantId: String(invite.tenant_id),
          email: String(invite.email),
          roles: invite.roles,
          userId,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "username or email already exists");
      }
      throw error;
    }

    await ctx.ports.audit.record({
      tenantId: accepted.tenantId,
      actorUserId: accepted.userId,
      action: "invite.accept",
      entity: "user_invite",
      entityId: accepted.inviteId,
      data: {
        userId: accepted.userId,
        email: accepted.email,
        roles: accepted.roles,
      },
    });
    return { ok: true };
  });
}
