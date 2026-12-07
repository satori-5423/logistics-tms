import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext, Principal, Role } from "@logistics/contracts";
import {
  AppError,
  PasswordResetConfirmInputSchema,
  PasswordResetRequestInputSchema,
  permissionsFor,
  RefreshTokenInputSchema,
  RoleSchema,
} from "@logistics/contracts";
import { parseBody, parseQuery, principalOf, requireAuth, requirePermission, userAgentOf } from "./http.ts";
import type { AuthRateLimiters } from "./auth-rate-limit.ts";
import {
  assertAuthRateLimit,
  authRateLimitConfigFromEnv,
  createAuthRateLimiters,
  loginRateLimitKey,
  passwordResetRateLimitKey,
} from "./auth-rate-limit.ts";
import { AUDIT_EXPORT_MAX_ROWS, auditCsv, type AuditExportItem } from "./audit-export.ts";
import { createApiKey, listApiKeys, revokeApiKey } from "./api-key-store.ts";
import { buildTotpUri, generateTotpSecret, verifyTotpCode } from "./totp.ts";
import { withTransaction } from "./tx.ts";
import { createPlatformService } from "./service.ts";
import { registerInviteRoutes } from "./invite-routes.ts";

const AUDIT_EXPORT_V2_MAX_ROWS = 10_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function isValidAuditDate(value: string): boolean {
  if (DATE_ONLY.test(value) || /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return Number.isFinite(new Date(value).getTime());
  }
  return false;
}

function auditFrom(value: string | undefined): string | null {
  if (!value) return null;
  return DATE_ONLY.test(value) ? `${value}T00:00:00.000Z` : new Date(value).toISOString();
}

function auditTo(value: string | undefined): { value: string; inclusive: boolean } | null {
  if (!value) return null;
  if (!DATE_ONLY.test(value)) {
    return { value: new Date(value).toISOString(), inclusive: true };
  }
  const next = new Date(`${value}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { value: next.toISOString(), inclusive: false };
}

const RegisterInput = z.object({
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_.-]+$/, "username may only contain letters, digits, dot, dash and underscore"),
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
  displayName: z.string().max(120).optional(),
});

const LoginInput = z.object({
  login: z.string().min(1).max(200),
  password: z.string().min(1).max(200),
  // Keep malformed or missing codes on the UNAUTHORIZED path instead of
  // returning a validation error that reveals TOTP is enabled.
  totpCode: z.string().max(20).optional(),
});

const TotpCodeInput = z.object({
  code: z.string().regex(/^\d{6}$/, "code must be six digits"),
});

const ApiKeyInput = z.object({
  name: z.string().trim().min(1).max(100),
  roles: z.array(z.enum(RoleSchema)).min(1).default(["customer"]),
  customerId: z.string().uuid().optional(),
});

const BindCustomerInput = z.object({
  customerId: z.string().uuid(),
});

const RolesInput = z.object({
  roles: z.array(z.enum(RoleSchema)).min(1),
});

const ImpersonateParams = z.object({ id: z.string().uuid() });
const IMPERSONATION_TTL = "15m";
const IMPERSONATION_TTL_MS = 15 * 60 * 1000;

export interface PlatformRouteDeps {
  /** Optional limiter overrides for tests and multi-instance deployments. */
  rateLimiters?: Partial<AuthRateLimiters>;
}

export function registerPlatformRoutes(
  app: FastifyInstance,
  ctx: ModuleContext,
  deps: PlatformRouteDeps = {},
): void {
  const service = createPlatformService(ctx.db, ctx.config);
  const defaults = createAuthRateLimiters(authRateLimitConfigFromEnv());
  const loginIpLimiter = deps.rateLimiters?.loginIp ?? defaults.loginIp;
  const loginAccountLimiter = deps.rateLimiters?.loginAccount ?? defaults.loginAccount;
  const registerLimiter = deps.rateLimiters?.register ?? defaults.register;
  const refreshIpLimiter = deps.rateLimiters?.refreshIp ?? defaults.refreshIp;
  const logoutIpLimiter = deps.rateLimiters?.logoutIp ?? defaults.logoutIp;
  const passwordResetIpLimiter =
    deps.rateLimiters?.passwordResetIp ?? defaults.passwordResetIp;
  const passwordResetEmailLimiter =
    deps.rateLimiters?.passwordResetEmail ?? defaults.passwordResetEmail;
  const passwordResetConfirmIpLimiter =
    deps.rateLimiters?.passwordResetConfirmIp ?? defaults.passwordResetConfirmIp;

  registerInviteRoutes(app, ctx, { registerLimiter });

  app.post("/api/v1/auth/register", async (request, reply) => {
    assertAuthRateLimit(request, reply, registerLimiter.check(request.ip), "registration");
    const input = parseBody(RegisterInput, request.body);
    let user;
    try {
      user = await service.createUser({
        tenantId: ctx.config.defaultTenantId,
        username: input.username,
        email: input.email,
        password: input.password,
        roles: ["customer"],
        customerStatus: "pending",
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "username or email already exists");
      }
      throw error;
    }
    const tokens = await service.issueSession(
      {
        id: user.id,
        tenantId: user.tenant_id,
        roles: user.roles,
      },
      userAgentOf(request),
    );
    reply.code(201);
    return {
      token: tokens.token,
      refreshToken: tokens.refreshToken,
      principal: toPrincipal(user),
    };
  });

  app.post("/api/v1/auth/login", async (request, reply) => {
    assertAuthRateLimit(request, reply, loginIpLimiter.check(request.ip), "login");
    const input = parseBody(LoginInput, request.body);
    assertAuthRateLimit(
      request,
      reply,
      loginAccountLimiter.check(loginRateLimitKey(input.login)),
      "login",
    );
    const user = await service.findUserByLogin(ctx.config.defaultTenantId, input.login);
    if (!user || !user.active) throw new AppError("UNAUTHORIZED", "invalid credentials");
    if (accountLocked(user.locked_until)) throw new AppError("UNAUTHORIZED", "invalid credentials");
    const ok = await service.verifyPassword(input.password, user.password_hash);
    if (!ok) {
      const failure = await service.recordLoginFailure(user.tenant_id, user.id);
      if (failure.lockedNow) {
        await ctx.ports.audit.record({
          tenantId: user.tenant_id,
          actorUserId: user.id,
          action: "auth.lockout",
          entity: "user",
          entityId: user.id,
          data: {
            failedAttempts: failure.failedAttempts,
            lockedUntil: failure.lockedUntil?.toISOString() ?? null,
          },
        });
      }
      throw new AppError("UNAUTHORIZED", "invalid credentials");
    }
    if (user.totp_enabled) {
      const code = input.totpCode?.trim();
      if (!code || !user.totp_secret || !verifyTotpCode(user.totp_secret, code)) {
        throw new AppError("UNAUTHORIZED", "invalid credentials");
      }
    }
    await service.recordLoginSuccess(user.tenant_id, user.id);
    const tokens = await service.issueSession(
      {
        id: user.id,
        tenantId: user.tenant_id,
        roles: user.roles,
      },
      userAgentOf(request),
    );
    return {
      token: tokens.token,
      refreshToken: tokens.refreshToken,
      principal: toPrincipal(user),
    };
  });

  app.post(
    "/api/v1/auth/totp/setup",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      assertTotpEligible(principal);
      const user = await service.findUser(principal.tenantId, principal.userId);
      if (!user) throw new AppError("UNAUTHORIZED", "authentication required");
      if (user.totp_enabled) throw new AppError("CONFLICT", "TOTP is already enabled");

      const secret = generateTotpSecret();
      const saved = await service.setTotpSecret(principal.tenantId, principal.userId, secret);
      if (!saved) throw new AppError("CONFLICT", "TOTP is already enabled");
      return {
        secret,
        otpauthUri: buildTotpUri({ secret, username: user.username }),
      };
    },
  );

  app.post(
    "/api/v1/auth/totp/confirm",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      assertTotpEligible(principal);
      const input = parseBody(TotpCodeInput, request.body);
      const user = await service.findUser(principal.tenantId, principal.userId);
      if (!user) throw new AppError("UNAUTHORIZED", "authentication required");
      if (user.totp_enabled) throw new AppError("CONFLICT", "TOTP is already enabled");
      if (!user.totp_secret) throw new AppError("CONFLICT", "TOTP setup has not been started");
      if (!verifyTotpCode(user.totp_secret, input.code)) {
        throw new AppError("UNAUTHORIZED", "invalid TOTP code");
      }
      if (!(await service.enableTotp(principal.tenantId, principal.userId))) {
        throw new AppError("CONFLICT", "TOTP setup has not been started");
      }
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "auth.totp.enable",
        entity: "user",
        entityId: principal.userId,
      });
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/auth/totp/disable",
    { preHandler: [requireAuth()] },
    async (request) => {
      const principal = principalOf(request);
      assertTotpEligible(principal);
      const input = parseBody(TotpCodeInput, request.body);
      const user = await service.findUser(principal.tenantId, principal.userId);
      if (!user) throw new AppError("UNAUTHORIZED", "authentication required");
      if (!user.totp_enabled || !user.totp_secret) {
        throw new AppError("CONFLICT", "TOTP is not enabled");
      }
      if (!verifyTotpCode(user.totp_secret, input.code)) {
        throw new AppError("UNAUTHORIZED", "invalid TOTP code");
      }
      if (!(await service.disableTotp(principal.tenantId, principal.userId))) {
        throw new AppError("CONFLICT", "TOTP is not enabled");
      }
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "auth.totp.disable",
        entity: "user",
        entityId: principal.userId,
      });
      return { ok: true };
    },
  );

  app.post("/api/v1/auth/refresh", async (request, reply) => {
    assertAuthRateLimit(request, reply, refreshIpLimiter.check(request.ip), "refresh");
    const input = parseBody(RefreshTokenInputSchema, request.body);
    const session = await service.rotateRefreshToken(input.refreshToken, userAgentOf(request));
    if (!session) throw new AppError("UNAUTHORIZED", "invalid or expired refresh token");
    return {
      token: session.token,
      refreshToken: session.refreshToken,
      principal: toPrincipal(session.user),
    };
  });

  app.post("/api/v1/auth/logout", async (request, reply) => {
    assertAuthRateLimit(request, reply, logoutIpLimiter.check(request.ip), "logout");
    const input = parseBody(RefreshTokenInputSchema, request.body);
    await service.revokeRefreshToken(input.refreshToken);
    reply.code(204);
    return reply.send();
  });

  app.post("/api/v1/auth/password-reset/request", async (request, reply) => {
    assertAuthRateLimit(
      request,
      reply,
      passwordResetIpLimiter.check(request.ip),
      "password reset",
    );
    const input = parseBody(PasswordResetRequestInputSchema, request.body);
    assertAuthRateLimit(
      request,
      reply,
      passwordResetEmailLimiter.check(passwordResetRateLimitKey(input.email)),
      "password reset",
    );
    const reset = await service.requestPasswordReset(ctx.config.defaultTenantId, input.email);
    if (reset && ctx.config.nodeEnv !== "production") {
      const resetUrl = `/login?resetToken=${encodeURIComponent(reset.token)}`;
      request.log.info(
        {
          userId: reset.user.id,
          email: reset.user.email,
          resetToken: reset.token,
          resetUrl,
          expiresAt: reset.expiresAt.toISOString(),
        },
        "password reset token issued (development delivery)",
      );
    }
    reply.code(202);
    return { ok: true };
  });

  app.post("/api/v1/auth/password-reset/confirm", async (request, reply) => {
    assertAuthRateLimit(
      request,
      reply,
      passwordResetConfirmIpLimiter.check(request.ip),
      "password reset confirmation",
    );
    const input = parseBody(PasswordResetConfirmInputSchema, request.body);
    const result = await service.resetPassword(input.token, input.password);
    if (!result) throw new AppError("UNAUTHORIZED", "invalid or expired password reset token");
    await ctx.ports.audit.record({
      tenantId: result.tenantId,
      action: "password.reset",
      entity: "user",
      entityId: result.userId,
    });
    return { ok: true };
  });

  app.get("/api/v1/auth/me", async (request) => {
    const principal = principalOf(request);
    const customer = principal.customerId
      ? await ctx.ports.mdm.getCustomer(principal.tenantId, principal.customerId)
      : null;
    return {
      principal,
      customer: customer ? { id: customer.id, code: customer.code, name: customer.name } : null,
    };
  });

  app.get(
    "/api/v1/platform/users",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const query = request.query as { status?: string; q?: string };
      const status = query.status ?? "all";
      const q = query.q ?? "";
      const { rows } = await ctx.db.query(
        `select u.id, u.username, u.email, u.active, u.customer_id, u.customer_status,
                u.created_at,
                coalesce(string_agg(r.role, ',' order by r.role), '') as roles
           from platform.app_user u
           left join platform.user_role r on r.user_id = u.id
          where u.tenant_id = $1
            and ($2 = 'all' or u.customer_status = $2)
            and ($3 = '' or u.username ilike '%' || $3 || '%' or u.email ilike '%' || $3 || '%')
          group by u.id
          order by u.created_at desc
          limit 200`,
        [principal.tenantId, status, q],
      );
      return {
        items: rows.map((row) => ({
          id: row["id"],
          username: row["username"],
          email: row["email"],
          active: row["active"],
          customerId: row["customer_id"],
          customerStatus: row["customer_status"],
          roles: String(row["roles"] ?? "")
            .split(",")
            .filter(Boolean),
          createdAt: row["created_at"],
        })),
      };
    },
  );

  app.post(
    "/api/v1/platform/users/:id/bind-customer",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const input = parseBody(BindCustomerInput, request.body);
      const customer = await ctx.ports.mdm.getCustomer(principal.tenantId, input.customerId);
      if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      const { rowCount } = await ctx.db.query(
        `update platform.app_user
            set customer_id = $1, customer_status = 'active'
          where tenant_id = $2 and id = $3`,
        [input.customerId, principal.tenantId, params.id],
      );
      if (!rowCount) throw new AppError("NOT_FOUND", "user not found");
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "customer.bind",
        entity: "user",
        entityId: params.id,
        data: { customerId: input.customerId },
      });
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/platform/users/:id/roles",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id: string };
      const input = parseBody(RolesInput, request.body);
      await withTransaction(ctx.db, async (client) => {
        const { rowCount } = await client.query(
          `select 1 from platform.app_user where tenant_id = $1 and id = $2 for update`,
          [principal.tenantId, params.id],
        );
        if (!rowCount) throw new AppError("NOT_FOUND", "user not found");
        await client.query(`delete from platform.user_role where user_id = $1`, [params.id]);
        for (const role of input.roles) {
          await client.query(`insert into platform.user_role (user_id, role) values ($1, $2)`, [
            params.id,
            role,
          ]);
        }
      });
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "roles.update",
        entity: "user",
        entityId: params.id,
        data: { roles: input.roles },
      });
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/platform/users/:id/impersonate",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = ImpersonateParams.safeParse(request.params);
      if (!params.success) {
        throw new AppError("VALIDATION_FAILED", "invalid user id", params.error.issues);
      }

      const target = await service.findUser(principal.tenantId, params.data.id);
      if (!target || !target.active) {
        throw new AppError("NOT_FOUND", "user not found");
      }
      if (target.id === principal.userId || target.roles.includes("admin")) {
        throw new AppError("CONFLICT", "cannot impersonate an admin");
      }

      const familyId = randomUUID();
      const expiresAt = new Date(Date.now() + IMPERSONATION_TTL_MS);
      await ctx.db.query(
        `insert into platform.refresh_token
           (id, tenant_id, user_id, family_id, token_hash, expires_at, user_agent)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          randomUUID(),
          target.tenant_id,
          target.id,
          familyId,
          randomBytes(32).toString("hex"),
          expiresAt,
          "impersonation",
        ],
      );
      const token = await service.issueToken(
        { id: target.id, tenantId: target.tenant_id, roles: target.roles },
        familyId,
        IMPERSONATION_TTL,
      );
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "user.impersonate",
        entity: "user",
        entityId: target.id,
        data: {
          username: target.username,
          expiresAt: expiresAt.toISOString(),
        },
      });
      return {
        token,
        expiresAt: expiresAt.toISOString(),
        principal: toPrincipal(target),
      };
    },
  );

  app.get(
    "/api/v1/platform/api-keys",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const items = await listApiKeys(ctx.db, principal.tenantId);
      return { items };
    },
  );

  app.post(
    "/api/v1/platform/api-keys",
    { preHandler: [requirePermission("platform:admin")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const input = parseBody(ApiKeyInput, request.body);
      const roles = input.roles ?? ["customer"];
      if (input.customerId && !roles.includes("customer")) {
        throw new AppError("VALIDATION_FAILED", "customerId requires the customer role");
      }
      if (input.customerId) {
        const customer = await ctx.ports.mdm.getCustomer(principal.tenantId, input.customerId);
        if (!customer) throw new AppError("NOT_FOUND", "customer not found");
      }

      const created = await createApiKey(ctx.db, {
        tenantId: principal.tenantId,
        customerId: input.customerId ?? null,
        name: input.name,
        roles,
      });
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "api_key.create",
        entity: "api_key",
        entityId: created.item.id,
        data: {
          name: input.name,
          prefix: created.item.prefix,
          roles,
          customerId: input.customerId ?? null,
        },
      });
      reply.code(201);
      return { ...created.item, token: created.token };
    },
  );

  app.delete(
    "/api/v1/platform/api-keys/:id",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const params = request.params as { id?: string };
      const parsedId = z.string().uuid().safeParse(params.id);
      if (!parsedId.success) {
        throw new AppError("VALIDATION_FAILED", "invalid api key id", parsedId.error.issues);
      }
      const revoked = await revokeApiKey(ctx.db, principal.tenantId, parsedId.data);
      if (!revoked) throw new AppError("NOT_FOUND", "api key not found");
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "api_key.revoke",
        entity: "api_key",
        entityId: parsedId.data,
      });
      return { ok: true };
    },
  );

  const AuditFilters = z.object({
    action: z.string().trim().max(100).optional(),
    entity: z.string().max(100).optional(),
    entityId: z.string().max(200).optional(),
    actorUserId: z.string().uuid().optional(),
  });

  const AuditQuery = AuditFilters.extend({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  });

  const AuditExportQuery = AuditFilters.extend({
    limit: z.coerce.number().int().min(1).default(AUDIT_EXPORT_MAX_ROWS),
    offset: z.coerce.number().int().min(0).default(0),
    format: z.enum(["csv", "json"]).default("csv"),
  });

  const AuditDateFilter = z.string().trim().refine(isValidAuditDate, "invalid date filter");
  const AuditExportV2Query = z.object({
    format: z.enum(["csv", "json"]).default("csv"),
    from: AuditDateFilter.optional(),
    to: AuditDateFilter.optional(),
    actor: z.string().trim().max(200).optional(),
    action: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).default(AUDIT_EXPORT_V2_MAX_ROWS),
  });

  async function loadAuditItems(
    tenantId: string,
    filters: z.infer<typeof AuditFilters>,
    limit: number,
    offset: number,
  ): Promise<AuditExportItem[]> {
    const { rows } = await ctx.db.query(
      `select id, actor_user_id, action, entity, entity_id, data, created_at
         from platform.audit_log
        where tenant_id = $1
          and ($2 = '' or position(lower($2) in lower(action)) > 0)
          and ($3 = '' or entity = $3)
          and ($4 = '' or entity_id = $4)
          and ($5::uuid is null or actor_user_id = $5)
        order by created_at desc, id desc
        limit $6 offset $7`,
      [
        tenantId,
        filters.action ?? "",
        filters.entity ?? "",
        filters.entityId ?? "",
        filters.actorUserId ?? null,
        limit,
        offset,
      ],
    );
    return rows.map((row) => ({
      id: String(row["id"]),
      actorUserId: row["actor_user_id"] == null ? null : String(row["actor_user_id"]),
      action: String(row["action"]),
      entity: String(row["entity"]),
      entityId: row["entity_id"] == null ? null : String(row["entity_id"]),
      data: row["data"],
      createdAt:
        row["created_at"] instanceof Date
          ? row["created_at"].toISOString()
          : String(row["created_at"]),
    }));
  }

  async function loadAuditExportV2(
    tenantId: string,
    query: {
      format?: "csv" | "json";
      from?: string;
      to?: string;
      actor?: string;
      action?: string;
      limit?: number;
    },
  ): Promise<{ items: AuditExportItem[]; total: number }> {
    const from = auditFrom(query.from);
    const to = auditTo(query.to);
    const toOperator = to?.inclusive === false ? "<" : "<=";
    const filters = [
      tenantId,
      from,
      to?.value ?? null,
      query.actor ?? "",
      query.action ?? "",
    ];
    const where = `al.tenant_id = $1
      and ($2::timestamptz is null or al.created_at >= $2::timestamptz)
      and ($3::timestamptz is null or al.created_at ${toOperator} $3::timestamptz)
      and ($4 = '' or al.actor_user_id::text = $4
        or exists (
          select 1 from platform.app_user u
           where u.id = al.actor_user_id and u.username = $4
        ))
      and ($5 = '' or position(lower($5) in lower(al.action)) > 0)`;

    const { rows: countRows } = await ctx.db.query(
      `select count(*)::int as total from platform.audit_log al where ${where}`,
      filters,
    );
    const total = Number(countRows[0]?.["total"] ?? 0);
    if (total > AUDIT_EXPORT_V2_MAX_ROWS) return { items: [], total };

    const limit = query.limit ?? AUDIT_EXPORT_V2_MAX_ROWS;
    const { rows } = await ctx.db.query(
      `select al.id, al.actor_user_id, al.action, al.entity, al.entity_id, al.data, al.created_at
         from platform.audit_log al
        where ${where}
        order by al.created_at desc, al.id desc
        limit $6`,
      [...filters, limit],
    );
    return {
      total,
      items: rows.map((row) => ({
        id: String(row["id"]),
        actorUserId: row["actor_user_id"] == null ? null : String(row["actor_user_id"]),
        action: String(row["action"]),
        entity: String(row["entity"]),
        entityId: row["entity_id"] == null ? null : String(row["entity_id"]),
        data: row["data"],
        createdAt:
          row["created_at"] instanceof Date
            ? row["created_at"].toISOString()
            : String(row["created_at"]),
      })),
    };
  }

  app.get(
    "/api/v1/audit/export",
    { preHandler: [requirePermission("platform:admin")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const query = parseQuery(AuditExportV2Query, request.query);
      const limit = query.limit ?? AUDIT_EXPORT_V2_MAX_ROWS;
      if (limit > AUDIT_EXPORT_V2_MAX_ROWS) {
        throw new AppError(
          "UNPROCESSABLE",
          `audit export is limited to ${AUDIT_EXPORT_V2_MAX_ROWS} rows; narrow the filters`,
        );
      }

      const { items, total } = await loadAuditExportV2(principal.tenantId, query);
      if (total > AUDIT_EXPORT_V2_MAX_ROWS) {
        throw new AppError(
          "UNPROCESSABLE",
          `audit export is limited to ${AUDIT_EXPORT_V2_MAX_ROWS} rows; narrow the filters`,
        );
      }

      if ((query.format ?? "csv") === "json") {
        reply.header("content-type", "application/json; charset=utf-8");
        reply.header("content-disposition", 'attachment; filename="audit-export.json"');
        return items;
      }

      reply.header("content-type", "text/csv; charset=utf-8");
      reply.header("content-disposition", 'attachment; filename="audit-export.csv"');
      return reply.send(auditCsv(items));
    },
  );

  app.get(
    "/api/v1/platform/audit-logs",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const query = parseQuery(AuditQuery, request.query);
      const limit = query.limit ?? 50;
      const offset = query.offset ?? 0;
      const items = await loadAuditItems(principal.tenantId, query, limit, offset);
      return { items, limit, offset };
    },
  );

  app.get(
    "/api/v1/platform/audit-logs/export",
    { preHandler: [requirePermission("platform:admin")] },
    async (request, reply) => {
      const principal = principalOf(request);
      const query = parseQuery(AuditExportQuery, request.query);
      const limit = query.limit ?? AUDIT_EXPORT_MAX_ROWS;
      const offset = query.offset ?? 0;
      if (limit > AUDIT_EXPORT_MAX_ROWS) {
        throw new AppError(
          "UNPROCESSABLE",
          `audit export is limited to ${AUDIT_EXPORT_MAX_ROWS} rows`,
        );
      }

      const items = await loadAuditItems(principal.tenantId, query, limit, offset);
      if ((query.format ?? "csv") === "json") {
        reply.header("content-disposition", 'attachment; filename="audit-logs.json"');
        return { items };
      }

      reply.header("content-type", "text/csv; charset=utf-8");
      reply.header("content-disposition", 'attachment; filename="audit-logs.csv"');
      return reply.send(auditCsv(items));
    },
  );

  app.get("/api/v1/platform/tenants/current", async (request) => {
    const principal = principalOf(request);
    const { rows } = await ctx.db.query(
      `select id, slug, name from platform.tenant where id = $1`,
      [principal.tenantId],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "tenant not found");
    return { id: row["id"], slug: row["slug"], name: row["name"] };
  });
}

function toPrincipal(user: {
  id: string;
  tenant_id: string;
  username: string;
  roles: Role[];
  customer_id: string | null;
  customer_status: string;
}): Principal {
  const principal: Principal = {
    userId: user.id,
    tenantId: user.tenant_id,
    username: user.username,
    roles: user.roles,
    permissions: permissionsFor(user.roles),
  };
  if (user.customer_status === "active" && user.customer_id) {
    principal.customerId = user.customer_id;
  }
  return principal;
}

function accountLocked(lockedUntil: Date | null): boolean {
  return lockedUntil !== null && lockedUntil.getTime() > Date.now();
}

function assertTotpEligible(principal: Principal): void {
  if (!principal.roles.includes("admin") && !principal.roles.includes("finance")) {
    throw new AppError("FORBIDDEN", "TOTP is only available for admin and finance accounts");
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

