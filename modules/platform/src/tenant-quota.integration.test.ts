import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerApiRateLimitHook } from "./api-rate-limit.ts";
import { FileService } from "./file-service.ts";
import { registerTenantQuotaRoutes } from "./tenant-quota-routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const PASSWORD = "Secret#2026";

describeWithDb("tenant quotas", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = {
    nodeEnv: "test",
    apiPort: 0,
    databaseUrl,
    jwtSecret: "test-only-secret-0123456789abcdef0123456789abcdef",
    defaultTenantId: tenantA,
    defaultTenantSlug: "quota",
    corsOrigins: [],
    publicTrackingEnabled: false,
  };

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let directory: string;
  let files: FileService;
  let adminA: UserRow;
  let staffA: UserRow;
  let staffB: UserRow;
  let adminAToken: string;
  let staffAToken: string;
  let staffBToken: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    for (const [tenantId, slug] of [
      [tenantA, "quota-a"],
      [tenantB, "quota-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Tenant quota ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    adminA = await createUser(tenantA, "admin-a", ["admin"]);
    staffA = await createUser(tenantA, "staff-a", ["staff"]);
    staffB = await createUser(tenantB, "staff-b", ["staff"]);
    adminAToken = await tokenFor(adminA);
    staffAToken = await tokenFor(staffA);
    staffBToken = await tokenFor(staffB);
    directory = await mkdtemp(join(tmpdir(), "logistics-quota-"));
    files = new FileService(pool, directory, 1024);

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
        mdm: { getCustomer: async () => null },
        audit: {
          record: async () => undefined,
        },
      } as unknown as Ports,
    } as unknown as ModuleContext;
    registerApiRateLimitHook(app, { db: pool, limitPerMinute: 100, now: () => 0 });
    registerTenantQuotaRoutes(app, ctx);
    app.get("/api/v1/quota-test", async () => ({ ok: true }));
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const tenantId of [tenantA, tenantB]) {
      await pool?.query(`delete from platform.audit_log where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.file_object where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.tenant_quota where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.app_user where tenant_id = $1`, [tenantId]);
      await pool?.query(`delete from platform.tenant where id = $1`, [tenantId]);
    }
    await pool?.end();
    await rm(directory, { recursive: true, force: true });
  });

  async function createUser(
    tenantId: string,
    prefix: string,
    roles: Array<"admin" | "staff">,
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

  it("reads defaults, writes quotas and enforces storage limits", async () => {
    const anonymous = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant-quota",
    });
    expect(anonymous.statusCode).toBe(401);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant-quota",
      headers: auth(staffAToken),
    });
    expect(staff.statusCode).toBe(403);

    const defaults = await app.inject({
      method: "GET",
      url: "/api/v1/platform/tenant-quota",
      headers: auth(adminAToken),
    });
    expect(defaults.statusCode).toBe(200);
    expect(defaults.json()).toEqual({
      tenantId: tenantA,
      maxStorageBytes: null,
      maxRequestsPerMinute: null,
      updatedAt: null,
    });

    const update = await app.inject({
      method: "PUT",
      url: "/api/v1/platform/tenant-quota",
      headers: auth(adminAToken),
      payload: { maxStorageBytes: 1, maxRequestsPerMinute: 50 },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      tenantId: tenantA,
      maxStorageBytes: 1,
      maxRequestsPerMinute: 50,
    });

    const read = await app.inject({
      method: "GET",
      url: `/api/v1/platform/tenant-quota?tenantId=${tenantA}`,
      headers: auth(adminAToken),
    });
    expect(read.json()).toMatchObject({ maxStorageBytes: 1, maxRequestsPerMinute: 50 });

    const unknown = await app.inject({
      method: "GET",
      url: `/api/v1/platform/tenant-quota?tenantId=${randomUUID()}`,
      headers: auth(adminAToken),
    });
    expect(unknown.statusCode).toBe(403);

    const otherTenant = await app.inject({
      method: "GET",
      url: `/api/v1/platform/tenant-quota?tenantId=${tenantB}`,
      headers: auth(adminAToken),
    });
    expect(otherTenant.statusCode).toBe(403);

    const crossTenantWrite = await app.inject({
      method: "PUT",
      url: "/api/v1/platform/tenant-quota",
      headers: auth(adminAToken),
      payload: { tenantId: tenantB, maxRequestsPerMinute: 7 },
    });
    expect(crossTenantWrite.statusCode).toBe(403);
    const tenantBQuota = await pool.query(
      `select 1 from platform.tenant_quota where tenant_id = $1`,
      [tenantB],
    );
    expect(tenantBQuota.rowCount).toBe(0);

    await expect(
      files.save({
        tenantId: tenantA,
        filename: "over.png",
        contentType: "image/png",
        data: new Uint8Array([1, 2]),
      }),
    ).rejects.toMatchObject({ code: "QUOTA_EXCEEDED", status: 413 });

    const allowed = await files.save({
      tenantId: tenantA,
      filename: "fits.png",
      contentType: "image/png",
      data: new Uint8Array([1]),
    });
    expect(allowed.sizeBytes).toBe(1);
  });

  it("uses tenant request quotas before the global limit", async () => {
    await pool.query(
      `insert into platform.tenant_quota (tenant_id, max_requests_per_minute)
       values ($1, 2)`,
      [tenantB],
    );

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/quota-test",
          headers: auth(staffBToken),
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/quota-test",
          headers: auth(staffBToken),
        })
      ).statusCode,
    ).toBe(200);

    const blocked = await app.inject({
      method: "GET",
      url: "/api/v1/quota-test",
      headers: auth(staffBToken),
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
    expect(blocked.headers["retry-after"]).toBeDefined();
  });
});
