import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseApiKeyToken } from "./api-key.ts";
import { AuditService } from "./ports.ts";
import { registerCustomerApiKeyRoutes } from "./customer-api-key-routes.ts";
import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

describeWithDb("platform API keys", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerAId = randomUUID();
  const customerBId = randomUUID();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "test-only-secret-0123456789abcdef0123456789abcdef",
    defaultTenantId: tenantA,
    defaultTenantSlug: "api-key",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let adminA: UserRow;
  let adminB: UserRow;
  let staffA: UserRow;
  let customerAUser: UserRow;
  let customerBUser: UserRow;
  let unboundCustomer: UserRow;
  let adminAToken: string;
  let adminBToken: string;
  let staffAToken: string;
  let customerAUserToken: string;
  let customerBUserToken: string;
  let unboundCustomerToken: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    for (const [tenantId, slug] of [
      [tenantA, "api-key-a"],
      [tenantB, "api-key-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `API key ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    customerAUser = await createUser(tenantA, "customer-a", ["customer"]);
    customerBUser = await createUser(tenantB, "customer-b", ["customer"]);
    unboundCustomer = await createUser(tenantA, "unbound-customer", ["customer"]);
    await pool.query(
      `update platform.app_user set customer_id = $1, customer_status = 'active' where id = $2`,
      [customerAId, customerAUser.id],
    );
    await pool.query(
      `update platform.app_user set customer_id = $1, customer_status = 'active' where id = $2`,
      [customerBId, customerBUser.id],
    );
    adminAToken = await tokenFor(adminA);
    adminBToken = await tokenFor(adminB);
    staffAToken = await tokenFor(staffA);
    customerAUserToken = await tokenFor(customerAUser);
    customerBUserToken = await tokenFor(customerBUser);
    unboundCustomerToken = await tokenFor(unboundCustomer);

    const customers = new Map<string, Map<string, unknown>>([
      [
        tenantA,
        new Map([
          [
            customerAId,
            {
              id: customerAId,
              code: "CUS-A",
              name: "Customer A",
              contactName: null,
              contactPhone: null,
              email: null,
              city: null,
              createdAt: new Date().toISOString(),
            },
          ],
        ]),
      ],
      [
        tenantB,
        new Map([
          [
            customerBId,
            {
              id: customerBId,
              code: "CUS-B",
              name: "Customer B",
              contactName: null,
              contactPhone: null,
              email: null,
              city: null,
              createdAt: new Date().toISOString(),
            },
          ],
        ]),
      ],
    ]);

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
    const ctx = {
      db: pool,
      config,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      ports: {
        mdm: {
          getCustomer: async (tenantId: string, customerId: string) =>
            customers.get(tenantId)?.get(customerId) ?? null,
        },
        audit: new AuditService(pool),
      } as unknown as Ports,
    } as unknown as ModuleContext;
    registerPlatformRoutes(app, ctx);
    registerCustomerApiKeyRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const tenantId of [tenantA, tenantB]) {
      await pool?.query(`delete from platform.audit_log where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.api_key where tenant_id = $1`, [tenantId]);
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

  async function createKey(token: string, payload: Record<string, unknown>) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/platform/api-keys",
      headers: auth(token),
      payload,
    });
    expect(response.statusCode).toBe(201);
    return response.json() as {
      id: string;
      token: string;
      prefix: string;
      roles: string[];
      customerId: string | null;
      revokedAt: string | null;
    };
  }

  it("creates a scoped key, returns the token once and lists it without secrets", async () => {
    const created = await createKey(adminAToken, {
      name: "Customer portal",
      roles: ["customer"],
      customerId: customerAId,
    });
    expect(created.token).toMatch(/^ltms_/);
    expect(created).toMatchObject({ roles: ["customer"], customerId: customerAId, revokedAt: null });

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/platform/api-keys",
      headers: auth(adminAToken),
    });
    expect(list.statusCode).toBe(200);
    const items = list.json().items as Array<Record<string, unknown>>;
    const item = items.find((entry) => entry["id"] === created.id)!;
    expect(item).toMatchObject({ prefix: created.prefix, name: "Customer portal" });
    expect(item).not.toHaveProperty("token");
    expect(item).not.toHaveProperty("secretHash");
    expect(JSON.stringify(list.json())).not.toContain(parseApiKeyToken(created.token)!.secret);

    const otherTenant = await app.inject({
      method: "GET",
      url: "/api/v1/platform/api-keys",
      headers: auth(adminBToken),
    });
    expect(otherTenant.statusCode).toBe(200);
    expect(otherTenant.json().items).toEqual([]);
  });

  it("authenticates with a Bearer API key and uses its roles and customer", async () => {
    const created = await createKey(adminAToken, {
      name: "Customer portal auth",
      roles: ["customer"],
      customerId: customerAId,
    });

    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(created.token),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      principal: {
        userId: created.id,
        tenantId: tenantA,
        roles: ["customer"],
        customerId: customerAId,
      },
      customer: { id: customerAId, code: "CUS-A" },
    });

    const { rows } = await pool.query(
      `select last_used_at from platform.api_key where id = $1`,
      [created.id],
    );
    expect(rows[0]?.["last_used_at"]).not.toBeNull();
  });

  it("rejects a wrong secret and a revoked key", async () => {
    const created = await createKey(adminAToken, { name: "Wrong secret" });
    const parsed = parseApiKeyToken(created.token)!;
    const wrongSecret = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(`ltms_${parsed.prefix}_wrong-secret`),
    });
    expect(wrongSecret.statusCode).toBe(401);

    const revoke = await app.inject({
      method: "DELETE",
      url: `/api/v1/platform/api-keys/${created.id}`,
      headers: auth(adminAToken),
    });
    expect(revoke.statusCode).toBe(200);

    const revoked = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(created.token),
    });
    expect(revoked.statusCode).toBe(401);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/platform/api-keys",
      headers: auth(adminAToken),
    });
    const item = (list.json().items as Array<Record<string, unknown>>).find(
      (entry) => entry["id"] === created.id,
    )!;
    expect(item["revokedAt"]).toEqual(expect.any(String));
  });

  it("uses key roles for platform permissions", async () => {
    const adminKey = await createKey(adminAToken, { name: "Admin key", roles: ["admin"] });
    const list = await app.inject({
      method: "GET",
      url: "/api/v1/platform/api-keys",
      headers: auth(adminKey.token),
    });
    expect(list.statusCode).toBe(200);
  });

  it("requires platform admin and validates the customer scope", async () => {
    const anonymous = await app.inject({
      method: "GET",
      url: "/api/v1/platform/api-keys",
    });
    expect(anonymous.statusCode).toBe(401);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/platform/api-keys",
      headers: auth(staffAToken),
    });
    expect(staff.statusCode).toBe(403);

    const wrongRole = await app.inject({
      method: "POST",
      url: "/api/v1/platform/api-keys",
      headers: auth(adminAToken),
      payload: { name: "Bad scope", roles: ["staff"], customerId: customerAId },
    });
    expect(wrongRole.statusCode).toBe(400);

    const otherTenantCustomer = await app.inject({
      method: "POST",
      url: "/api/v1/platform/api-keys",
      headers: auth(adminAToken),
      payload: { name: "Other customer", roles: ["customer"], customerId: customerBId },
    });
    expect(otherTenantCustomer.statusCode).toBe(404);
  });

  it("supports customer self-service keys with forced customer scope", async () => {
    const unbound = await app.inject({
      method: "GET",
      url: "/api/v1/customer/api-keys",
      headers: auth(unboundCustomerToken),
    });
    expect(unbound.statusCode).toBe(403);

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/customer/api-keys",
      headers: auth(customerAUserToken),
      payload: {
        name: "Self service",
        roles: ["admin"],
        customerId: customerBId,
      },
    });
    expect(create.statusCode).toBe(201);
    const created = create.json() as {
      id: string;
      token: string;
      roles: string[];
      customerId: string | null;
      revokedAt: string | null;
    };
    expect(created.token).toMatch(/^ltms_/);
    expect(created).toMatchObject({
      roles: ["customer"],
      customerId: customerAId,
      revokedAt: null,
    });

    const listA = await app.inject({
      method: "GET",
      url: "/api/v1/customer/api-keys",
      headers: auth(customerAUserToken),
    });
    expect(listA.statusCode).toBe(200);
    expect(listA.json().items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: created.id, customerId: customerAId }),
      ]),
    );

    const listB = await app.inject({
      method: "GET",
      url: "/api/v1/customer/api-keys",
      headers: auth(customerBUserToken),
    });
    expect(listB.json().items).toEqual([]);

    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(created.token),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      principal: {
        userId: created.id,
        roles: ["customer"],
        customerId: customerAId,
      },
    });

    const crossCustomerDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/customer/api-keys/${created.id}`,
      headers: auth(customerBUserToken),
    });
    expect(crossCustomerDelete.statusCode).toBe(404);

    const stillActive = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(created.token),
    });
    expect(stillActive.statusCode).toBe(200);

    const deleteOwn = await app.inject({
      method: "DELETE",
      url: `/api/v1/customer/api-keys/${created.id}`,
      headers: auth(customerAUserToken),
    });
    expect(deleteOwn.statusCode).toBe(200);

    const revoked = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(created.token),
    });
    expect(revoked.statusCode).toBe(401);

    const listAfter = await app.inject({
      method: "GET",
      url: "/api/v1/customer/api-keys",
      headers: auth(customerAUserToken),
    });
    const item = (listAfter.json().items as Array<Record<string, unknown>>).find(
      (entry) => entry["id"] === created.id,
    )!;
    expect(item["revokedAt"]).toEqual(expect.any(String));
  });

  it("rotates a customer key atomically and invalidates the old token", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/customer/api-keys",
      headers: auth(customerAUserToken),
      payload: { name: "Rotate me" },
    });
    expect(create.statusCode).toBe(201);
    const oldKey = create.json() as {
      id: string;
      name: string;
      prefix: string;
      token: string;
      customerId: string;
      revokedAt: string | null;
    };

    const rotate = await app.inject({
      method: "POST",
      url: `/api/v1/customer/api-keys/${oldKey.id}/rotate`,
      headers: auth(customerAUserToken),
    });
    expect(rotate.statusCode).toBe(200);
    const newKey = rotate.json() as {
      id: string;
      name: string;
      prefix: string;
      token: string;
      roles: string[];
      customerId: string | null;
      revokedAt: string | null;
    };
    expect(newKey.id).not.toBe(oldKey.id);
    expect(newKey).toMatchObject({
      name: "Rotate me",
      roles: ["customer"],
      customerId: customerAId,
      revokedAt: null,
    });
    expect(newKey.token).toMatch(/^ltms_/);
    expect(newKey.prefix).not.toBe(oldKey.prefix);

    const oldToken = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(oldKey.token),
    });
    expect(oldToken.statusCode).toBe(401);

    const newToken = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(newKey.token),
    });
    expect(newToken.statusCode).toBe(200);
    expect(newToken.json()).toMatchObject({
      principal: { userId: newKey.id, customerId: customerAId, roles: ["customer"] },
    });

    const rows = await pool.query<{
      id: string;
      revoked_at: Date | null;
    }>(
      `select id, revoked_at from platform.api_key where id = any($1::uuid[]) order by id`,
      [[oldKey.id, newKey.id]],
    );
    const byId = new Map(rows.rows.map((row) => [String(row.id), row.revoked_at]));
    expect(byId.get(oldKey.id)).not.toBeNull();
    expect(byId.get(newKey.id)).toBeNull();

    const audit = await pool.query<{
      action: string;
      entity_id: string;
      data: Record<string, unknown>;
    }>(
      `select action, entity_id, data
         from platform.audit_log
        where tenant_id = $1 and action = 'api_key.rotate'
        order by created_at desc
        limit 1`,
      [tenantA],
    );
    expect(audit.rows[0]).toMatchObject({
      action: "api_key.rotate",
      entity_id: newKey.id,
      data: {
        oldId: oldKey.id,
        newId: newKey.id,
        oldPrefix: oldKey.prefix,
        newPrefix: newKey.prefix,
      },
    });

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/customer/api-keys",
      headers: auth(customerAUserToken),
    });
    const items = list.json().items as Array<{ id: string; revokedAt: string | null }>;
    expect(items.find((item) => item.id === oldKey.id)?.revokedAt).toEqual(expect.any(String));
    expect(items.find((item) => item.id === newKey.id)?.revokedAt).toBeNull();

    const rotateAgain = await app.inject({
      method: "POST",
      url: `/api/v1/customer/api-keys/${oldKey.id}/rotate`,
      headers: auth(customerAUserToken),
    });
    expect(rotateAgain.statusCode).toBe(404);

    const crossCustomer = await app.inject({
      method: "POST",
      url: `/api/v1/customer/api-keys/${newKey.id}/rotate`,
      headers: auth(customerBUserToken),
    });
    expect(crossCustomer.statusCode).toBe(404);

    const stillActive = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(newKey.token),
    });
    expect(stillActive.statusCode).toBe(200);

    const unbound = await app.inject({
      method: "POST",
      url: `/api/v1/customer/api-keys/${newKey.id}/rotate`,
      headers: auth(unboundCustomerToken),
    });
    expect(unbound.statusCode).toBe(403);

    const anonymous = await app.inject({
      method: "POST",
      url: `/api/v1/customer/api-keys/${newKey.id}/rotate`,
    });
    expect(anonymous.statusCode).toBe(401);

    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/customer/api-keys/not-a-uuid/rotate",
      headers: auth(customerAUserToken),
    });
    expect(invalid.statusCode).toBe(400);
  });
});
