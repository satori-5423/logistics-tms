import { randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import type { AppConfig, Db, Principal, Role } from "@logistics/contracts";
import { permissionsFor, RoleSchema } from "@logistics/contracts";
import { hashPassword, verifyPassword } from "./password.ts";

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
  roles: Role[];
}

export interface PlatformService {
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, stored: string): Promise<boolean>;
  issueToken(user: { id: string; tenantId: string; roles: Role[] }): Promise<string>;
  authenticate(token: string): Promise<Principal | null>;
  findUser(tenantId: string, userId: string): Promise<UserRow | null>;
  findUserByLogin(tenantId: string, login: string): Promise<UserRow | null>;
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
    roles,
  };
}

const USER_SELECT = `
  select u.id, u.tenant_id, u.username, u.email, u.password_hash, u.display_name,
         u.active, u.customer_id, u.customer_status,
         coalesce(string_agg(r.role, ',' order by r.role), '') as roles
    from platform.app_user u
    left join platform.user_role r on r.user_id = u.id
`;

export function createPlatformService(db: Db, config: AppConfig): PlatformService {
  const secret = new TextEncoder().encode(config.jwtSecret);

  async function findUserByLogin(tenantId: string, login: string): Promise<UserRow | null> {
    const { rows } = await db.query(
      `${USER_SELECT} where u.tenant_id = $1 and (u.username = $2 or u.email = $2) group by u.id`,
      [tenantId, login],
    );
    const row = rows[0];
    return row ? rowToUser(row) : null;
  }

  async function findUser(tenantId: string, userId: string): Promise<UserRow | null> {
    const { rows } = await db.query(
      `${USER_SELECT} where u.tenant_id = $1 and u.id = $2 group by u.id`,
      [tenantId, userId],
    );
    const row = rows[0];
    return row ? rowToUser(row) : null;
  }

  return {
    hashPassword,
    verifyPassword,
    findUser,
    findUserByLogin,

    async issueToken(user) {
      return new SignJWT({ tid: user.tenantId, roles: user.roles })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(user.id)
        .setIssuedAt()
        .setExpirationTime("12h")
        .sign(secret);
    },

    async authenticate(token) {
      try {
        const { payload } = await jwtVerify(token, secret);
        const userId = payload.sub;
        const tenantId = typeof payload["tid"] === "string" ? payload["tid"] : undefined;
        if (!userId || !tenantId) return null;
        const user = await findUser(tenantId, userId);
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
        return null;
      }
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
      const created = await findUser(input.tenantId, id);
      if (!created) throw new Error("failed to load created user");
      return created;
    },
  };
}
