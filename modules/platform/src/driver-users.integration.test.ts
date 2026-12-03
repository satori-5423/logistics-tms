import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";

import { registerDriverUserRoutes } from "./driver-user-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { authHeader as auth, cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, issueTestToken, preparePlatformDatabase } from "./test-support.ts";

const PASSWORD = "Secret#2026";

interface DriverUserItem {
  id: string;
  username: string;
  email: string;
}

describeWithDb("driver users", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantA, defaultTenantSlug: "driver-users" });

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let adminA: UserRow;
  let staffA: UserRow;
  let warehouseA: UserRow;
  let driverA1: UserRow;
  let driverA2: UserRow;
  let inactiveDriverA: UserRow;
  let driverB: UserRow;
  let staffB: UserRow;
  let adminAToken: string;
  let staffAToken: string;
  let warehouseAToken: string;
  let staffBToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    for (const [tenantId, slug] of [
      [tenantA, "driver-a"],
      [tenantB, "driver-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Driver users ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    warehouseA = await createUser(tenantA, "warehouse-a", ["warehouse"]);
    driverA1 = await createUser(tenantA, "driver-a-1", ["driver"]);
    driverA2 = await createUser(tenantA, "driver-a-2", ["driver"]);
    inactiveDriverA = await createUser(tenantA, "driver-a-off", ["driver"]);
    driverB = await createUser(tenantB, "driver-b-1", ["driver"]);
    staffB = await createUser(tenantB, "staff-b", ["staff"]);
    await pool.query(`update platform.app_user set active = false where id = $1`, [
      inactiveDriverA.id,
    ]);

    adminAToken = await tokenFor(adminA);
    staffAToken = await tokenFor(staffA);
    warehouseAToken = await tokenFor(warehouseA);
    staffBToken = await tokenFor(staffB);

    app = createTestApp({ service });
    const ctx = createTestContext({ db: pool, config });
    registerDriverUserRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanupPlatformTenants(pool, [tenantA, tenantB]);
    await pool?.end();
  });

  async function createUser(
    tenantId: string,
    prefix: string,
    roles: Array<"admin" | "staff" | "warehouse" | "driver">,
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

  function tokenFor(user: UserRow): Promise<string> {
    return issueTestToken(service, user);
  }

  async function list(token: string) {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/driver-users",
      headers: auth(token),
    });
    expect(response.statusCode).toBe(200);
    return (response.json() as { items: DriverUserItem[] }).items;
  }

  it("lists only active driver users in the caller tenant", async () => {
    const items = await list(staffAToken);
    expect(items.map((item) => item.id).sort()).toEqual([driverA1.id, driverA2.id].sort());
    expect(items.map((item) => item.username)).toEqual(
      [...items.map((item) => item.username)].sort(),
    );
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(["email", "id", "username"]);
    }
    expect(items.some((item) => item.id === inactiveDriverA.id)).toBe(false);
  });

  it("isolates tenants and requires transport write", async () => {
    expect((await list(adminAToken)).map((item) => item.id).sort()).toEqual(
      [driverA1.id, driverA2.id].sort(),
    );
    expect((await list(staffBToken)).map((item) => item.id)).toEqual([driverB.id]);

    const anonymous = await app.inject({ method: "GET", url: "/api/v1/driver-users" });
    expect(anonymous.statusCode).toBe(401);

    const readOnly = await app.inject({
      method: "GET",
      url: "/api/v1/driver-users",
      headers: auth(warehouseAToken),
    });
    expect(readOnly.statusCode).toBe(403);
  });
});
