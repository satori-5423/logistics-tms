import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

describeWithDb("platform route security", () => {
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
    defaultTenantSlug: "tenant-a",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let adminA: UserRow;
  let adminB: UserRow;
  let staffA: UserRow;
  let userB: UserRow;
  let customerA: UserRow;
  let adminAToken: string;
  let adminBToken: string;
  let customerAToken: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }

    for (const [tenantId, slug] of [
      [tenantA, "security-a"],
      [tenantB, "security-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Security test ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    userB = await createUser(tenantB, "user-b", ["customer"]);
    customerA = await createUser(tenantA, "customer-a", ["customer"]);

    adminAToken = await tokenFor(adminA);
    adminBToken = await tokenFor(adminB);
    customerAToken = await tokenFor(customerA);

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
        audit: { record: async () => undefined },
      } as unknown as Ports,
    } as unknown as ModuleContext;
    registerPlatformRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const tenantId of [tenantA, tenantB]) {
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

  it("rejects unauthenticated admin requests", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/platform/users" });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: "UNAUTHORIZED" } });
  });

  it("rejects customer accounts from platform admin routes", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/users",
      headers: auth(customerAToken),
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("lists users from the caller's tenant only", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/users",
      headers: auth(adminBToken),
    });
    expect(response.statusCode).toBe(200);
    const items = response.json().items as Array<{ id: string }>;
    const ids = items.map((item) => item.id);
    expect(ids).toContain(adminB.id);
    expect(ids).toContain(userB.id);
    expect(ids).not.toContain(adminA.id);
    expect(ids).not.toContain(staffA.id);
  });

  it("does not let an admin change roles of another tenant's user", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/platform/users/${adminB.id}/roles`,
      headers: auth(adminAToken),
      payload: { roles: ["staff"] },
    });
    expect(response.statusCode).toBe(404);

    const { rows } = await pool.query(`select role from platform.user_role where user_id = $1 order by role`, [
      adminB.id,
    ]);
    expect(rows.map((row) => row["role"])).toEqual(["admin"]);
  });

  it("still lets an admin change roles inside its own tenant", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/platform/users/${staffA.id}/roles`,
      headers: auth(adminAToken),
      payload: { roles: ["staff", "finance"] },
    });
    expect(response.statusCode).toBe(200);

    const { rows } = await pool.query(`select role from platform.user_role where user_id = $1 order by role`, [
      staffA.id,
    ]);
    expect(rows.map((row) => row["role"])).toEqual(["finance", "staff"]);
  });

  it("does not let an admin bind a customer from another tenant", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/platform/users/${userB.id}/bind-customer`,
      headers: auth(adminBToken),
      payload: { customerId: customerAId },
    });
    expect(response.statusCode).toBe(404);

    const { rows } = await pool.query(
      `select customer_id, customer_status from platform.app_user where id = $1`,
      [userB.id],
    );
    expect(rows[0]).toMatchObject({ customer_id: null, customer_status: "none" });
  });

  it("binds a customer from the caller's tenant", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/platform/users/${userB.id}/bind-customer`,
      headers: auth(adminBToken),
      payload: { customerId: customerBId },
    });
    expect(response.statusCode).toBe(200);

    const { rows } = await pool.query(
      `select customer_id, customer_status from platform.app_user where id = $1`,
      [userB.id],
    );
    expect(rows[0]).toMatchObject({ customer_id: customerBId, customer_status: "active" });
  });

  it("returns the caller's current tenant", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenants/current",
      headers: auth(adminBToken),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: tenantB });
  });

  it("filters audit actions by case-insensitive substring in the caller tenant", async () => {
    for (const action of ["stock.receive", "stock.adjust", "order.created"]) {
      await pool.query(
        `insert into platform.audit_log (id, tenant_id, action, entity) values ($1, $2, $3, 'test')`,
        [randomUUID(), tenantA, action],
      );
    }
    await pool.query(
      `insert into platform.audit_log (id, tenant_id, action, entity) values ($1, $2, $3, 'test')`,
      [randomUUID(), tenantB, "stock.receive"],
    );

    const search = async (action: string) => {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/platform/audit-logs?action=${encodeURIComponent(action)}`,
        headers: auth(adminAToken),
      });
      expect(response.statusCode).toBe(200);
      return (response.json().items as Array<{ action: string }>).map((item) => item.action);
    };

    expect((await search("stock")).sort()).toEqual(["stock.adjust", "stock.receive"]);
    expect((await search("STOCK")).sort()).toEqual(["stock.adjust", "stock.receive"]);
    expect(await search("receive")).toEqual(["stock.receive"]);
    expect(await search("missing")).toEqual([]);
  });
});
