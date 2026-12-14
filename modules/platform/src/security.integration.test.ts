import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";

import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import {
  createAuditLogFixture,
  createTenantFixture,
  createUserFixture,
} from "./test-factories.ts";
import { authHeader as auth, cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, issueTestToken, preparePlatformDatabase } from "./test-support.ts";

describeWithDb("platform route security", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const customerAId = randomUUID();
  const customerBId = randomUUID();
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantA, defaultTenantSlug: "tenant-a" });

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
    pool = createTestPool();
    await preparePlatformDatabase(pool);

    for (const [tenantId, slug] of [
      [tenantA, "security-a"],
      [tenantB, "security-b"],
    ] as const) {
      await createTenantFixture({
        db: pool,
        id: tenantId,
        slug: `${slug}-${tenantId.slice(0, 8)}`,
        name: `Security test ${slug}`,
      });
    }

    service = createPlatformService(pool, config);
    adminA = await createUserFixture({ db: pool, tenantId: tenantA, roles: ["admin"] });
    adminB = await createUserFixture({ db: pool, tenantId: tenantB, roles: ["admin"] });
    staffA = await createUserFixture({ db: pool, tenantId: tenantA, roles: ["staff"] });
    userB = await createUserFixture({ db: pool, tenantId: tenantB, roles: ["customer"] });
    customerA = await createUserFixture({ db: pool, tenantId: tenantA, roles: ["customer"] });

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

    app = createTestApp({ service });
    const ctx = createTestContext({
      db: pool,
      config,
      ports: {
        mdm: {
          getCustomer: async (tenantId: string, customerId: string) =>
            customers.get(tenantId)?.get(customerId) ?? null,
        },
      },
    });
    registerPlatformRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
    await pool?.end();
  });

  function tokenFor(user: UserRow): Promise<string> {
    return issueTestToken(service, user);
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
      await createAuditLogFixture({ db: pool, tenantId: tenantA, action, entity: "test" });
    }
    await createAuditLogFixture({ db: pool, tenantId: tenantB, action: "stock.receive", entity: "test" });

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
