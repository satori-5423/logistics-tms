import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig, Db } from "@logistics/contracts";

import { registerHealthRoutes } from "./health-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { authHeader as auth, cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, issueTestToken, preparePlatformDatabase } from "./test-support.ts";

const PASSWORD = "Secret#2026";

describeWithDb("platform health", () => {
  const tenantId = randomUUID();
  const tenantB = randomUUID();
  const fileId = randomUUID();
  const fileBId = randomUUID();
  const outboxId = randomUUID();
  const outboxBId = randomUUID();
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantId, defaultTenantSlug: "health" });

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let badApp: FastifyInstance;
  let admin: UserRow;
  let adminB: UserRow;
  let staff: UserRow;
  let adminToken: string;
  let adminBToken: string;
  let staffToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
      tenantId,
      `health-${tenantId.slice(0, 8)}`,
      "Health test",
    ]);
    await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
      tenantB,
      `health-b-${tenantB.slice(0, 8)}`,
      "Health test B",
    ]);

    service = createPlatformService(pool, config);
    admin = await createUser(tenantId, "admin", ["admin"]);
    adminB = await createUser(tenantB, "admin-b", ["admin"]);
    staff = await createUser(tenantId, "staff", ["staff"]);
    adminToken = await tokenFor(admin);
    adminBToken = await tokenFor(adminB);
    staffToken = await tokenFor(staff);

    await pool.query(`delete from platform.outbox where tenant_id = any($1::uuid[])`, [
      [tenantId, tenantB],
    ]);
    await pool.query(
      `insert into platform.file_object
         (id, tenant_id, filename, content_type, size_bytes, storage_path)
       values ($1, $2, $3, $4, $5, $6)`,
      [fileId, tenantId, "health.txt", "text/plain", 123, `/tmp/${fileId}`],
    );
    await pool.query(
      `insert into platform.file_object
         (id, tenant_id, filename, content_type, size_bytes, storage_path)
       values ($1, $2, $3, $4, $5, $6)`,
      [fileBId, tenantB, "health-b.txt", "text/plain", 999, `/tmp/${fileBId}`],
    );
    await pool.query(
      `insert into platform.outbox
         (id, tenant_id, name, version, payload, occurred_at)
       values ($1, $2, $3, 1, '{}'::jsonb, now() - interval '1 hour')`,
      [outboxBId, tenantB, "health.b"],
    );

    app = buildApp(pool);
    badApp = buildApp({
      query: async () => {
        throw new Error("database unavailable");
      },
    } as unknown as Db);
    await app.ready();
    await badApp.ready();
  });

  afterAll(async () => {
    await app?.close();
    await badApp?.close();
    await cleanupPlatformTenants(pool, [tenantId, tenantB]);
    await pool?.end();
  });

  function buildApp(db: Db): FastifyInstance {
    const instance = createTestApp({ service });
    const ctx = createTestContext({ db, config });
    registerHealthRoutes(instance, ctx, { uptimeSeconds: () => 42 });
    return instance;
  }

  async function createUser(
    targetTenantId: string,
    prefix: string,
    roles: Array<"admin" | "staff">,
  ): Promise<UserRow> {
    const suffix = randomUUID().slice(0, 8);
    return service.createUser({
      tenantId: targetTenantId,
      username: `${prefix}-${suffix}`,
      email: `${prefix}-${suffix}@example.test`,
      password: PASSWORD,
      roles,
    });
  }

  function tokenFor(user: UserRow): Promise<string> {
    return issueTestToken(service, user);
  }

  it("reports healthy database, outbox and storage", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/health",
      headers: auth(adminToken),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ok",
      database: { ok: true, latencyMs: expect.any(Number) },
      outbox: { pending: 0, oldestAgeSeconds: 0 },
      storage: { usedBytes: expect.any(Number), fileCount: expect.any(Number) },
      uptimeSeconds: 42,
      issues: [],
    });
    const body = response.json() as { storage: { usedBytes: number; fileCount: number } };
    expect(body.storage).toEqual({ usedBytes: 123, fileCount: 1 });
  });

  it("isolates health counters between tenants", async () => {
    const tenantAHealth = await app.inject({
      method: "GET",
      url: "/api/v1/platform/health",
      headers: auth(adminToken),
    });
    expect(tenantAHealth.statusCode).toBe(200);
    expect(tenantAHealth.json()).toMatchObject({
      outbox: { pending: 0, oldestAgeSeconds: 0 },
      storage: { usedBytes: 123, fileCount: 1 },
    });

    const tenantBHealth = await app.inject({
      method: "GET",
      url: "/api/v1/platform/health",
      headers: auth(adminBToken),
    });
    expect(tenantBHealth.statusCode).toBe(200);
    const body = tenantBHealth.json() as {
      status: string;
      outbox: { pending: number; oldestAgeSeconds: number };
      storage: { usedBytes: number; fileCount: number };
      issues: string[];
    };
    expect(body.outbox.pending).toBe(1);
    expect(body.outbox.oldestAgeSeconds).toBeGreaterThanOrEqual(3_600);
    expect(body.storage).toEqual({ usedBytes: 999, fileCount: 1 });
    expect(body.status).toBe("degraded");
    expect(body.issues).toContain("outbox");
  });

  it("marks outbox backlog as degraded", async () => {
    await pool.query(
      `insert into platform.outbox
         (id, tenant_id, name, version, payload, occurred_at)
       values ($1, $2, $3, 1, '{}'::jsonb, now() - interval '5 minutes')`,
      [outboxId, tenantId, "health.test"],
    );

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/health",
      headers: auth(adminToken),
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      status: string;
      outbox: { pending: number; oldestAgeSeconds: number };
      issues: string[];
    };
    expect(body.status).toBe("degraded");
    expect(body.outbox.pending).toBe(1);
    expect(body.outbox.oldestAgeSeconds).toBeGreaterThanOrEqual(300);
    expect(body.outbox.oldestAgeSeconds).toBeLessThan(1_800);
    expect(body.issues).toContain("outbox");

    await pool.query(`delete from platform.outbox where id = $1`, [outboxId]);
  });

  it("requires platform admin", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/platform/health" });
    expect(anonymous.statusCode).toBe(401);

    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/platform/health",
      headers: auth(staffToken),
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it("returns 503 when the database is unavailable", async () => {
    const response = await badApp.inject({
      method: "GET",
      url: "/api/v1/platform/health",
      headers: auth(adminToken),
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: "unhealthy",
      database: { ok: false, latencyMs: expect.any(Number) },
      outbox: { pending: null, oldestAgeSeconds: null },
      storage: { usedBytes: null, fileCount: null },
      issues: ["database"],
    });
  });
});
