import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AppConfig, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { createApiKey } from "./api-key-store.ts";
import { registerCustomerUserRoutes } from "./customer-user-routes.ts";
import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

interface CustomerUserItem {
  id: string;
  username: string;
  email: string;
  displayName: string | null;
  active: boolean;
  customerAdmin: boolean;
  createdAt: string;
}

describeWithDb("customer team users", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const tenantC = randomUUID();
  const customerA1 = randomUUID();
  const customerA2 = randomUUID();
  const customerB = randomUUID();
  const customerC = randomUUID();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "customer-team-secret-0123456789abcdef",
    defaultTenantId: tenantA,
    defaultTenantSlug: "customer-team",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let adminA: UserRow;
  let customerAdminA: UserRow;
  let customerMemberA: UserRow;
  let customerOtherA: UserRow;
  let customerAdminB: UserRow;
  let customerSoloC: UserRow;
  let adminAToken: string;
  let customerAdminAToken: string;
  let customerMemberAToken: string;
  let customerSoloCToken: string;
  let audits: Array<Record<string, unknown>>;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    for (const [tenantId, slug] of [
      [tenantA, "customer-team-a"],
      [tenantB, "customer-team-b"],
      [tenantC, "customer-team-c"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Customer team ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    customerAdminA = await createCustomerUser(tenantA, "cadmin-a", customerA1, true);
    customerMemberA = await createCustomerUser(tenantA, "cmember-a", customerA1, false);
    customerOtherA = await createCustomerUser(tenantA, "cadmin-a2", customerA2, true);
    customerAdminB = await createCustomerUser(tenantB, "cadmin-b", customerB, true);
    customerSoloC = await createCustomerUser(tenantC, "cadmin-c", customerC, true);

    adminAToken = await tokenFor(adminA);
    customerAdminAToken = await tokenFor(customerAdminA);
    customerMemberAToken = await tokenFor(customerMemberA);
    customerSoloCToken = await tokenFor(customerSoloC);

    app = Fastify({ logger: false });
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      const header = request.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) return;
      request.principal = await service.authenticate(header.slice("Bearer ".length));
    });
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) {
        reply.code(error.status).send({
          error: { code: error.code, message: error.message, details: error.details },
        });
        return;
      }
      reply.code(500).send({ error: { code: "INTERNAL", message: "internal server error" } });
    });
    audits = [];
    const ctx = {
      db: pool,
      config,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      ports: {
        mdm: { getCustomer: async () => null },
        audit: {
          record: async (entry: Record<string, unknown>) => {
            audits.push(entry);
          },
        },
      } as unknown as Ports,
    } as unknown as ModuleContext;
    registerPlatformRoutes(app, ctx);
    registerCustomerUserRoutes(app, ctx);
    await app.ready();
  });

  beforeEach(() => {
    audits.length = 0;
  });

  afterAll(async () => {
    await app?.close();
    for (const tenantId of [tenantA, tenantB, tenantC]) {
      await pool?.query(`delete from platform.api_key where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.audit_log where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.app_user where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.tenant where id = $1`, [tenantId]);
    }
    await pool?.end();
  });

  async function createUser(
    tenantId: string,
    prefix: string,
    roles: Array<"admin" | "staff" | "customer">,
  ): Promise<UserRow> {
    const suffix = randomUUID().slice(0, 8);
    return service.createUser({
      tenantId,
      username: `${prefix}-${suffix}`,
      email: `${prefix}-${suffix}@example.test`,
      password: PASSWORD,
      roles,
    });
  }

  async function createCustomerUser(
    tenantId: string,
    prefix: string,
    customerId: string,
    customerAdmin: boolean,
  ): Promise<UserRow> {
    const user = await createUser(tenantId, prefix, ["customer"]);
    await pool.query(
      `update platform.app_user
          set customer_id = $1, customer_status = 'active', customer_admin = $2
        where id = $3`,
      [customerId, customerAdmin, user.id],
    );
    return user;
  }

  async function tokenFor(user: UserRow): Promise<string> {
    const session = await service.issueSession({
      id: user.id,
      tenantId: user.tenant_id,
      roles: user.roles,
    });
    return session.token;
  }

  function auth(token: string) {
    return { authorization: `Bearer ${token}` };
  }

  async function createTeamUser(
    token: string,
    overrides: Partial<{ username: string; email: string; password: string; customerAdmin: boolean }> = {},
  ): Promise<CustomerUserItem> {
    const suffix = randomUUID().slice(0, 8);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/customer/users",
      headers: auth(token),
      payload: {
        username: overrides.username ?? `team-${suffix}`,
        email: overrides.email ?? `team-${suffix}@example.test`,
        password: overrides.password ?? PASSWORD,
        displayName: "Team User",
        customerAdmin: overrides.customerAdmin ?? false,
      },
    });
    expect(response.statusCode).toBe(201);
    return response.json() as CustomerUserItem;
  }

  async function login(username: string, password = PASSWORD) {
    return app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { login: username, password },
    });
  }

  it("requires an active customer admin bound to a customer", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/customer/users" });
    expect(anonymous.statusCode).toBe(401);

    for (const token of [adminAToken, customerMemberAToken]) {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/customer/users",
        headers: auth(token),
      });
      expect(response.statusCode).toBe(403);
    }

    const apiKey = await createApiKey(pool, {
      tenantId: tenantA,
      customerId: customerA1,
      name: "team key",
      roles: ["customer"],
    });
    const keyResponse = await app.inject({
      method: "GET",
      url: "/api/v1/customer/users",
      headers: auth(apiKey.token),
    });
    expect(keyResponse.statusCode).toBe(403);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/customer/users",
      headers: auth(customerAdminAToken),
    });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: CustomerUserItem[] }).items;
    const ids = items.map((item) => item.id);
    expect(ids).toContain(customerAdminA.id);
    expect(ids).toContain(customerMemberA.id);
    expect(ids).not.toContain(customerOtherA.id);
    expect(ids).not.toContain(customerAdminB.id);
    expect(ids).not.toContain(customerSoloC.id);
    expect(JSON.stringify(list.json())).not.toContain("password");
    expect(items[0]).not.toHaveProperty("customerId");
  });

  it("creates active customer users with scrypt passwords and the customer role", async () => {
    const suffix = randomUUID().slice(0, 8);
    const username = `created-${suffix}`;
    const email = `created-${suffix}@example.test`;
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/customer/users",
      headers: auth(customerAdminAToken),
      payload: {
        username,
        email,
        password: PASSWORD,
        displayName: "Created User",
        customerAdmin: false,
      },
    });
    expect(response.statusCode).toBe(201);
    const created = response.json() as CustomerUserItem;
    expect(created).toMatchObject({
      username,
      email,
      displayName: "Created User",
      active: true,
      customerAdmin: false,
    });

    const { rows } = await pool.query<{
      customer_id: string;
      customer_status: string;
      active: boolean;
      customer_admin: boolean;
      password_hash: string;
    }>(
      `select customer_id, customer_status, active, customer_admin, password_hash
         from platform.app_user where id = $1`,
      [created.id],
    );
    expect(rows[0]).toMatchObject({
      customer_id: customerA1,
      customer_status: "active",
      active: true,
      customer_admin: false,
    });
    expect(rows[0]!.password_hash).not.toBe(PASSWORD);
    expect(await service.verifyPassword(PASSWORD, rows[0]!.password_hash)).toBe(true);
    const roles = await pool.query(`select role from platform.user_role where user_id = $1`, [
      created.id,
    ]);
    expect(roles.rows.map((row) => row["role"])).toEqual(["customer"]);

    const duplicateUsername = await app.inject({
      method: "POST",
      url: "/api/v1/customer/users",
      headers: auth(customerAdminAToken),
      payload: {
        username,
        email: `other-${suffix}@example.test`,
        password: PASSWORD,
      },
    });
    expect(duplicateUsername.statusCode).toBe(409);

    const duplicateEmail = await app.inject({
      method: "POST",
      url: "/api/v1/customer/users",
      headers: auth(customerAdminAToken),
      payload: {
        username: `other-${suffix}`,
        email,
        password: PASSWORD,
      },
    });
    expect(duplicateEmail.statusCode).toBe(409);

    const weakPassword = await app.inject({
      method: "POST",
      url: "/api/v1/customer/users",
      headers: auth(customerAdminAToken),
      payload: {
        username: `weak-${suffix}`,
        email: `weak-${suffix}@example.test`,
        password: "short",
      },
    });
    expect(weakPassword.statusCode).toBe(400);

    for (const token of [adminAToken, customerMemberAToken]) {
      const forbidden = await app.inject({
        method: "POST",
        url: "/api/v1/customer/users",
        headers: auth(token),
        payload: {
          username: `forbidden-${suffix}`,
          email: `forbidden-${suffix}@example.test`,
          password: PASSWORD,
        },
      });
      expect(forbidden.statusCode).toBe(403);
    }

    expect(audits.some((entry) => entry["action"] === "customer_user.create")).toBe(true);
  });

  it("logs in a created user with its password and honors customer admin rights", async () => {
    const created = await createTeamUser(customerAdminAToken, { customerAdmin: true });

    const loggedIn = await login(created.username);
    expect(loggedIn.statusCode).toBe(200);
    const body = loggedIn.json() as {
      token: string;
      principal: { roles: string[]; customerId?: string; permissions: string[] };
    };
    expect(body.principal.roles).toEqual(["customer"]);
    expect(body.principal.customerId).toBe(customerA1);
    expect(body.principal.permissions).toEqual([]);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/customer/users",
      headers: auth(body.token),
    });
    expect(list.statusCode).toBe(200);

    const another = await createTeamUser(body.token);
    expect(another.active).toBe(true);
  });

  it("updates team members, scopes targets and protects the last admin", async () => {
    const member = await createTeamUser(customerAdminAToken);
    const promoted = await app.inject({
      method: "PATCH",
      url: `/api/v1/customer/users/${member.id}`,
      headers: auth(customerAdminAToken),
      payload: { customerAdmin: true },
    });
    expect(promoted.statusCode).toBe(200);
    expect((promoted.json() as CustomerUserItem).customerAdmin).toBe(true);

    const deactivated = await app.inject({
      method: "PATCH",
      url: `/api/v1/customer/users/${member.id}`,
      headers: auth(customerAdminAToken),
      payload: { active: false },
    });
    expect(deactivated.statusCode).toBe(200);
    expect((deactivated.json() as CustomerUserItem).active).toBe(false);

    const empty = await app.inject({
      method: "PATCH",
      url: `/api/v1/customer/users/${member.id}`,
      headers: auth(customerAdminAToken),
      payload: {},
    });
    expect(empty.statusCode).toBe(400);

    const invalidId = await app.inject({
      method: "PATCH",
      url: "/api/v1/customer/users/not-a-uuid",
      headers: auth(customerAdminAToken),
      payload: { active: true },
    });
    expect(invalidId.statusCode).toBe(400);

    for (const id of [customerOtherA.id, customerAdminB.id, randomUUID()]) {
      const response = await app.inject({
        method: "PATCH",
        url: `/api/v1/customer/users/${id}`,
        headers: auth(customerAdminAToken),
        payload: { active: false },
      });
      expect(response.statusCode).toBe(404);
    }

    const memberUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/customer/users/${member.id}`,
      headers: auth(customerMemberAToken),
      payload: { active: false },
    });
    expect(memberUpdate.statusCode).toBe(403);

    for (const payload of [{ customerAdmin: false }, { active: false }]) {
      const lastAdmin = await app.inject({
        method: "PATCH",
        url: `/api/v1/customer/users/${customerSoloC.id}`,
        headers: auth(customerSoloCToken),
        payload,
      });
      expect(lastAdmin.statusCode).toBe(409);
      expect(lastAdmin.json()).toMatchObject({ error: { code: "CONFLICT" } });
    }

    const stillAdmin = await pool.query<{ active: boolean; customer_admin: boolean }>(
      `select active, customer_admin from platform.app_user where id = $1`,
      [customerSoloC.id],
    );
    expect(stillAdmin.rows[0]).toMatchObject({ active: true, customer_admin: true });
    expect(audits.some((entry) => entry["action"] === "customer_user.update")).toBe(true);
  });

  it("deactivates rather than deletes and blocks self and cross-customer targets", async () => {
    const target = await createTeamUser(customerAdminAToken);
    const targetTokenSession = await service.issueSession({
      id: target.id,
      tenantId: tenantA,
      roles: ["customer"],
    });

    const self = await app.inject({
      method: "DELETE",
      url: `/api/v1/customer/users/${customerAdminA.id}`,
      headers: auth(customerAdminAToken),
    });
    expect(self.statusCode).toBe(409);

    for (const id of [customerOtherA.id, customerAdminB.id, customerSoloC.id, randomUUID()]) {
      const response = await app.inject({
        method: "DELETE",
        url: `/api/v1/customer/users/${id}`,
        headers: auth(customerAdminAToken),
      });
      expect(response.statusCode).toBe(404);
    }

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/customer/users/${target.id}`,
      headers: auth(customerAdminAToken),
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const row = await pool.query<{ active: boolean }>(
      `select active from platform.app_user where id = $1`,
      [target.id],
    );
    expect(row.rows[0]!.active).toBe(false);

    const afterDeactivate = await app.inject({
      method: "GET",
      url: "/api/v1/customer/users",
      headers: auth(targetTokenSession.token),
    });
    expect(afterDeactivate.statusCode).toBe(401);

    const loginAfterDeactivate = await login(target.username);
    expect(loginAfterDeactivate.statusCode).toBe(401);
    expect(audits.some((entry) => entry["action"] === "customer_user.deactivate")).toBe(true);
  });
});
