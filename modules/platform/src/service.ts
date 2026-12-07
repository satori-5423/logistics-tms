import { createHash, randomBytes, randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import type { AppConfig, Db, Principal, Role } from "@logistics/contracts";
import { permissionsFor, RoleSchema } from "@logistics/contracts";
import { hashPassword, verifyPassword } from "./password.ts";
import { matchesApiKeySecret, parseApiKeyToken } from "./api-key.ts";
import { withTransaction } from "./tx.ts";

export const ACCESS_TOKEN_TTL = "12h";
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

export interface UserRow {
  id: string;
  tenant_id: string;
  username: string;
  email: string;
  password_hash: string;
  display_name: string | null;
  active: boolean;
  customer_id: string | null;
  customer_status: string;
  failed_attempts: number;
  locked_until: Date | null;
  totp_secret: string | null;
  totp_enabled: boolean;
  roles: Role[];
}

export interface LoginFailureState {
  failedAttempts: number;
  lockedUntil: Date | null;
  lockedNow: boolean;
}

export interface SessionTokens {
  token: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface RotatedSession extends SessionTokens {
  user: UserRow;
}

export interface PasswordResetIssued {
  user: UserRow;
  token: string;
  expiresAt: Date;
}

export interface PasswordResetResult {
  userId: string;
  tenantId: string;
}

export interface SessionInfo {
  id: string;
  createdAt: string;
  expiresAt: string;
  userAgent: string | null;
}

export interface PlatformService {
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, stored: string): Promise<boolean>;
  issueToken(
    user: { id: string; tenantId: string; roles: Role[] },
    sessionId?: string,
    expiresIn?: string,
  ): Promise<string>;
  issueSession(user: { id: string; tenantId: string; roles: Role[] }, userAgent?: string | null): Promise<SessionTokens>;
  authenticate(token: string): Promise<Principal | null>;
  rotateRefreshToken(token: string, userAgent?: string | null): Promise<RotatedSession | null>;
  revokeRefreshToken(token: string): Promise<void>;
  listSessions(tenantId: string, userId: string): Promise<SessionInfo[]>;
  revokeSession(tenantId: string, userId: string, sessionId: string): Promise<boolean>;
  revokeOtherSessions(tenantId: string, userId: string, refreshToken?: string): Promise<number>;
  recordLoginFailure(tenantId: string, userId: string): Promise<LoginFailureState>;
  recordLoginSuccess(tenantId: string, userId: string): Promise<void>;
  setTotpSecret(tenantId: string, userId: string, secret: string): Promise<boolean>;
  enableTotp(tenantId: string, userId: string): Promise<boolean>;
  disableTotp(tenantId: string, userId: string): Promise<boolean>;
  requestPasswordReset(tenantId: string, email: string): Promise<PasswordResetIssued | null>;
  resetPassword(token: string, newPassword: string): Promise<PasswordResetResult | null>;
  findUser(tenantId: string, userId: string): Promise<UserRow | null>;
  findUserByLogin(tenantId: string, login: string): Promise<UserRow | null>;
  findUserByEmail(tenantId: string, email: string): Promise<UserRow | null>;
  createUser(input: {
    tenantId: string;
    username: string;
    email: string;
    password: string;
    roles: Role[];
    customerStatus?: "none" | "pending" | "active";
  }): Promise<UserRow>;
}

function rowToUser(row: Record<string, unknown>): UserRow {
  const roles = String(row["roles"] ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter((r): r is Role => (RoleSchema as readonly string[]).includes(r));
  return {
    id: String(row["id"]),
    tenant_id: String(row["tenant_id"]),
    username: String(row["username"]),
    email: String(row["email"]),
    password_hash: String(row["password_hash"]),
    display_name: row["display_name"] == null ? null : String(row["display_name"]),
    active: Boolean(row["active"]),
    customer_id: row["customer_id"] == null ? null : String(row["customer_id"]),
    customer_status: String(row["customer_status"] ?? "none"),
    failed_attempts: Number(row["failed_attempts"] ?? 0),
    locked_until:
      row["locked_until"] == null
        ? null
        : row["locked_until"] instanceof Date
          ? row["locked_until"]
          : new Date(String(row["locked_until"])),
    totp_secret: row["totp_secret"] == null ? null : String(row["totp_secret"]),
    totp_enabled: Boolean(row["totp_enabled"]),
    roles,
  };
}

const USER_SELECT = `
  select u.id, u.tenant_id, u.username, u.email, u.password_hash, u.display_name,
         u.active, u.customer_id, u.customer_status, u.failed_attempts, u.locked_until,
         u.totp_secret, u.totp_enabled,
         coalesce(string_agg(r.role, ',' order by r.role), '') as roles
    from platform.app_user u
    left join platform.user_role r on r.user_id = u.id
`;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function isExpired(value: unknown): boolean {
  const timestamp = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  return !Number.isFinite(timestamp) || timestamp <= Date.now();
}

function isoDate(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

interface IssuedRefreshToken {
  id: string;
  token: string;
  expiresAt: Date;
}

interface ApiKeyRow {
  id: string;
  tenant_id: string;
  customer_id: string | null;
  name: string;
  roles: string[];
  secret_hash: string;
}

async function insertRefreshToken(
  db: Db,
  userId: string,
  tenantId: string,
  familyId: string,
  userAgent?: string | null,
): Promise<IssuedRefreshToken> {
  const id = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
  await db.query(
    `insert into platform.refresh_token
       (id, tenant_id, user_id, family_id, token_hash, expires_at, user_agent)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [id, tenantId, userId, familyId, hashToken(token), expiresAt, userAgent ?? null],
  );
  return { id, token, expiresAt };
}

export function createPlatformService(db: Db, config: AppConfig): PlatformService {
  const secret = new TextEncoder().encode(config.jwtSecret);

  async function loadUser(
    queryDb: Db,
    tenantId: string,
    userId: string,
    sessionId?: string,
  ): Promise<UserRow | null> {
    const params: unknown[] = [tenantId, userId];
    let sessionFilter = "";
    if (sessionId) {
      params.push(sessionId);
      sessionFilter = `
        and exists (
          select 1
            from platform.refresh_token t
           where t.family_id = $3
             and t.user_id = $2
             and t.tenant_id = $1
             and t.revoked_at is null
        )`;
    }
    const { rows } = await queryDb.query(
      `${USER_SELECT} where u.tenant_id = $1 and u.id = $2${sessionFilter} group by u.id`,
      params,
    );
    const row = rows[0];
    return row ? rowToUser(row) : null;
  }

  async function findUserByLogin(tenantId: string, login: string): Promise<UserRow | null> {
    const { rows } = await db.query(
      `${USER_SELECT} where u.tenant_id = $1 and (u.username = $2 or u.email = $2) group by u.id`,
      [tenantId, login],
    );
    const row = rows[0];
    return row ? rowToUser(row) : null;
  }

  async function findUserByEmail(tenantId: string, email: string): Promise<UserRow | null> {
    const { rows } = await db.query(
      `${USER_SELECT} where u.tenant_id = $1 and u.email = $2 group by u.id`,
      [tenantId, email],
    );
    const row = rows[0];
    return row ? rowToUser(row) : null;
  }

  async function issueToken(
    user: { id: string; tenantId: string; roles: Role[] },
    sessionId?: string,
    expiresIn?: string,
  ): Promise<string> {
    return new SignJWT({ tid: user.tenantId, roles: user.roles, ...(sessionId ? { sid: sessionId } : {}) })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(expiresIn ?? ACCESS_TOKEN_TTL)
      .sign(secret);
  }

  async function authenticateApiKey(token: string): Promise<Principal | null> {
    const parsed = parseApiKeyToken(token);
    if (!parsed) return null;
    const { rows } = await db.query<ApiKeyRow>(
      `select id, tenant_id, customer_id, name, roles, secret_hash
         from platform.api_key
        where prefix = $1 and revoked_at is null
        limit 1`,
      [parsed.prefix],
    );
    const row = rows[0];
    if (!row || !matchesApiKeySecret(parsed.secret, row.secret_hash)) return null;

    const roles = row.roles.filter((role): role is Role =>
      (RoleSchema as readonly string[]).includes(role),
    );
    const principal: Principal = {
      userId: row.id,
      tenantId: row.tenant_id,
      username: row.name,
      roles,
      permissions: permissionsFor(roles),
    };
    if (row.customer_id) principal.customerId = row.customer_id;
    await db
      .query(`update platform.api_key set last_used_at = now() where id = $1`, [row.id])
      .catch(() => undefined);
    return principal;
  }

  return {
    hashPassword,
    verifyPassword,
    findUserByLogin,
    findUserByEmail,
    findUser(tenantId, userId) {
      return loadUser(db, tenantId, userId);
    },

    issueToken,

    async issueSession(user, userAgent) {
      const familyId = randomUUID();
      const token = await issueToken(user, familyId);
      const refresh = await insertRefreshToken(db, user.id, user.tenantId, familyId, userAgent);
      return {
        token,
        refreshToken: refresh.token,
        refreshExpiresAt: refresh.expiresAt,
      };
    },

    async authenticate(token) {
      try {
        const { payload } = await jwtVerify(token, secret);
        const userId = payload.sub;
        const tenantId = typeof payload["tid"] === "string" ? payload["tid"] : undefined;
        const sessionId = typeof payload["sid"] === "string" ? payload["sid"] : undefined;
        if (!userId || !tenantId || !sessionId) return null;
        const user = await loadUser(db, tenantId, userId, sessionId);
        if (!user || !user.active) return null;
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
      } catch {
        return authenticateApiKey(token);
      }
    },

    async rotateRefreshToken(rawToken, userAgent) {
      const tokenHash = hashToken(rawToken);
      return withTransaction(db, async (client) => {
        const { rows } = await client.query(
          `select id, tenant_id, user_id, family_id, expires_at, revoked_at, user_agent
             from platform.refresh_token
            where token_hash = $1
            for update`,
          [tokenHash],
        );
        const row = rows[0];
        if (!row) return null;

        const familyId = String(row["family_id"]);
        if (row["revoked_at"] != null) {
          // A rotated or logged-out token was presented again. Revoke the whole
          // family so a stolen token cannot keep refreshing.
          await client.query(
            `update platform.refresh_token
                set revoked_at = coalesce(revoked_at, now())
              where family_id = $1`,
            [familyId],
          );
          return null;
        }

        if (isExpired(row["expires_at"])) return null;

        const user = await loadUser(client, String(row["tenant_id"]), String(row["user_id"]));
        if (!user || !user.active) return null;

        const rotated = await insertRefreshToken(
          client,
          user.id,
          user.tenant_id,
          familyId,
          userAgent ?? (row["user_agent"] == null ? null : String(row["user_agent"])),
        );
        await client.query(
          `update platform.refresh_token
              set revoked_at = now(), replaced_by = $2
            where id = $1`,
          [String(row["id"]), rotated.id],
        );
        const token = await issueToken(
          {
            id: user.id,
            tenantId: user.tenant_id,
            roles: user.roles,
          },
          familyId,
        );
        return {
          user,
          token,
          refreshToken: rotated.token,
          refreshExpiresAt: rotated.expiresAt,
        };
      });
    },

    async revokeRefreshToken(rawToken) {
      const tokenHash = hashToken(rawToken);
      await withTransaction(db, async (client) => {
        const { rows } = await client.query(
          `select family_id from platform.refresh_token where token_hash = $1 for update`,
          [tokenHash],
        );
        const row = rows[0];
        if (!row) return;
        await client.query(
          `update platform.refresh_token
              set revoked_at = coalesce(revoked_at, now())
            where family_id = $1`,
          [String(row["family_id"])],
        );
      });
    },

    async listSessions(tenantId, userId) {
      const { rows } = await db.query(
        `select id, issued_at, expires_at, user_agent
           from platform.refresh_token
          where tenant_id = $1 and user_id = $2
            and revoked_at is null and expires_at > now()
          order by issued_at desc, id desc`,
        [tenantId, userId],
      );
      return rows.map((row) => ({
        id: String(row["id"]),
        createdAt: isoDate(row["issued_at"]),
        expiresAt: isoDate(row["expires_at"]),
        userAgent: row["user_agent"] == null ? null : String(row["user_agent"]),
      }));
    },

    async revokeSession(tenantId, userId, sessionId) {
      return withTransaction(db, async (client) => {
        const { rows } = await client.query(
          `select family_id
             from platform.refresh_token
            where tenant_id = $1 and user_id = $2 and id = $3
              and revoked_at is null and expires_at > now()
            for update`,
          [tenantId, userId, sessionId],
        );
        const row = rows[0];
        if (!row) return false;
        await client.query(
          `update platform.refresh_token
              set revoked_at = coalesce(revoked_at, now())
            where tenant_id = $1 and user_id = $2 and family_id = $3`,
          [tenantId, userId, String(row["family_id"])],
        );
        return true;
      });
    },

    async revokeOtherSessions(tenantId, userId, refreshToken) {
      let currentFamily: string | null = null;
      if (refreshToken) {
        const { rows } = await db.query(
          `select family_id
             from platform.refresh_token
            where tenant_id = $1 and user_id = $2 and token_hash = $3
            limit 1`,
          [tenantId, userId, hashToken(refreshToken)],
        );
        if (rows[0]) currentFamily = String(rows[0]["family_id"]);
      }
      const { rowCount } = await db.query(
        `update platform.refresh_token
            set revoked_at = coalesce(revoked_at, now())
          where tenant_id = $1 and user_id = $2 and revoked_at is null
            and ($3::uuid is null or family_id <> $3)`,
        [tenantId, userId, currentFamily],
      );
      return rowCount ?? 0;
    },

    async recordLoginFailure(tenantId, userId) {
      return withTransaction(db, async (client) => {
        const { rows } = await client.query(
          `select failed_attempts, locked_until
             from platform.app_user
            where tenant_id = $1 and id = $2
            for update`,
          [tenantId, userId],
        );
        const row = rows[0];
        if (!row) return { failedAttempts: 0, lockedUntil: null, lockedNow: false };

        const now = Date.now();
        const lockedUntil =
          row["locked_until"] == null ? null : new Date(String(row["locked_until"]));
        if (lockedUntil !== null && lockedUntil.getTime() > now) {
          return {
            failedAttempts: Number(row["failed_attempts"] ?? 0),
            lockedUntil,
            lockedNow: true,
          };
        }

        // An expired lock starts a fresh window, otherwise keep counting.
        const attempts = (lockedUntil === null ? Number(row["failed_attempts"] ?? 0) : 0) + 1;
        const nextLockedUntil =
          attempts >= LOGIN_FAILURE_LIMIT ? new Date(now + LOGIN_LOCKOUT_MS) : null;
        await client.query(
          `update platform.app_user
              set failed_attempts = $1, locked_until = $2
            where tenant_id = $3 and id = $4`,
          [attempts, nextLockedUntil, tenantId, userId],
        );
        return {
          failedAttempts: attempts,
          lockedUntil: nextLockedUntil,
          lockedNow: attempts >= LOGIN_FAILURE_LIMIT,
        };
      });
    },

    async recordLoginSuccess(tenantId, userId) {
      await db.query(
        `update platform.app_user
            set failed_attempts = 0, locked_until = null
          where tenant_id = $1 and id = $2
            and (failed_attempts <> 0 or locked_until is not null)`,
        [tenantId, userId],
      );
    },

    async setTotpSecret(tenantId, userId, secret) {
      const { rowCount } = await db.query(
        `update platform.app_user
            set totp_secret = $1, totp_enabled = false
          where tenant_id = $2 and id = $3 and totp_enabled = false`,
        [secret, tenantId, userId],
      );
      return Boolean(rowCount);
    },

    async enableTotp(tenantId, userId) {
      const { rowCount } = await db.query(
        `update platform.app_user
            set totp_enabled = true
          where tenant_id = $1 and id = $2
            and totp_enabled = false and totp_secret is not null`,
        [tenantId, userId],
      );
      return Boolean(rowCount);
    },

    async disableTotp(tenantId, userId) {
      const { rowCount } = await db.query(
        `update platform.app_user
            set totp_secret = null, totp_enabled = false
          where tenant_id = $1 and id = $2 and totp_enabled = true`,
        [tenantId, userId],
      );
      return Boolean(rowCount);
    },

    async requestPasswordReset(tenantId, email) {
      const user = await findUserByEmail(tenantId, email);
      if (!user || !user.active) return null;

      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MS);
      await withTransaction(db, async (client) => {
        await client.query(
          `update platform.password_reset_token
              set used_at = coalesce(used_at, now())
            where tenant_id = $1 and user_id = $2 and used_at is null`,
          [tenantId, user.id],
        );
        await client.query(
          `insert into platform.password_reset_token
             (id, tenant_id, user_id, token_hash, expires_at)
           values ($1, $2, $3, $4, $5)`,
          [randomUUID(), tenantId, user.id, hashToken(token), expiresAt],
        );
      });
      return { user, token, expiresAt };
    },

    async resetPassword(rawToken, newPassword) {
      const tokenHash = hashToken(rawToken);
      const passwordHash = await hashPassword(newPassword);
      return withTransaction(db, async (client) => {
        const { rows } = await client.query(
          `select id, tenant_id, user_id, expires_at, used_at
             from platform.password_reset_token
            where token_hash = $1
            for update`,
          [tokenHash],
        );
        const row = rows[0];
        if (!row || row["used_at"] != null || isExpired(row["expires_at"])) return null;

        const tenantId = String(row["tenant_id"]);
        const user = await loadUser(client, tenantId, String(row["user_id"]));
        if (!user || !user.active) return null;

        await client.query(
          `update platform.app_user
              set password_hash = $1, failed_attempts = 0, locked_until = null
            where id = $2 and tenant_id = $3`,
          [passwordHash, user.id, tenantId],
        );
        await client.query(
          `update platform.password_reset_token
              set used_at = coalesce(used_at, now())
            where tenant_id = $1 and user_id = $2 and used_at is null`,
          [tenantId, user.id],
        );
        await client.query(
          `update platform.refresh_token
              set revoked_at = coalesce(revoked_at, now())
            where user_id = $1 and revoked_at is null`,
          [user.id],
        );
        return { userId: user.id, tenantId };
      });
    },

    async createUser(input) {
      const id = randomUUID();
      const passwordHash = await hashPassword(input.password);
      await db.query(
        `insert into platform.app_user
           (id, tenant_id, username, email, password_hash, customer_status)
         values ($1, $2, $3, $4, $5, $6)`,
        [id, input.tenantId, input.username, input.email, passwordHash, input.customerStatus ?? "none"],
      );
      for (const role of input.roles) {
        await db.query(`insert into platform.user_role (user_id, role) values ($1, $2)`, [id, role]);
      }
      const created = await loadUser(db, input.tenantId, id);
      if (!created) throw new Error("failed to load created user");
      return created;
    },
  };
}
