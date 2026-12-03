import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AppConfig } from "@logistics/contracts";

import { registerPlatformRoutes } from "./routes.ts";
import { createPlatformService, type PlatformService, type UserRow } from "./service.ts";
import { authHeader as auth, cleanupPlatformTenants, createTestApp, createTestConfig, createTestContext, createTestPool, describeWithDb, issueTestToken, preparePlatformDatabase } from "./test-support.ts";

const PASSWORD = "Secret#2026";

describeWithDb("audit log export", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const config: AppConfig = createTestConfig({ defaultTenantId: tenantA, defaultTenantSlug: "audit-export" });

  let pool: Pool;
  let service: PlatformService;
  let app: FastifyInstance;
  let admin: UserRow;
  let adminToken: string;
  let staffToken: string;

  beforeAll(async () => {
    pool = createTestPool();
    await preparePlatformDatabase(pool);
    for (const [tenantId, slug] of [
      [tenantA, "audit-export-a"],
      [tenantB, "audit-export-b"],
    ] as const) {
      await pool.query(`insert into platform.tenant (id, slug, name) values ($1, $2, $3)`, [
        tenantId,
        `${slug}-${tenantId.slice(0, 8)}`,
        `Audit export ${slug}`,
      ]);
    }

    service = createPlatformService(pool, config);
    admin = await createUser(tenantA, "admin", ["admin"]);
    const staff = await createUser(tenantA, "staff", ["staff"]);
    adminToken = await tokenFor(admin);
    staffToken = await tokenFor(staff);

    const rows: Array<{
      tenantId: string;
      action: string;
      entity: string;
      entityId?: string | null;
      data?: unknown;
      actorUserId?: string | null;
    }> = [
      {
        tenantId: tenantA,
        action: "stock.receive",
        entity: "stock",
        entityId: "=HYPERLINK(\"http://evil\")",
        data: { quantity: 3 },
        actorUserId: admin.id,
      },
      {
        tenantId: tenantA,
        action: "=SUM(1,2)",
        entity: 'Customer, "Quoted"\nNext',
        data: { note: "formula" },
      },
      { tenantId: tenantA, action: "+cmd", entity: "csv" },
      { tenantId: tenantA, action: "-cmd", entity: "csv" },
      { tenantId: tenantA, action: "@cmd", entity: "csv" },
      { tenantId: tenantA, action: "limit.one", entity: "limit-test" },
      { tenantId: tenantA, action: "limit.two", entity: "limit-test" },
      { tenantId: tenantA, action: "limit.three", entity: "limit-test" },
      { tenantId: tenantB, action: "tenant.only", entity: "csv" },
    ];

    for (const [index, row] of rows.entries()) {
      await pool.query(
        `insert into platform.audit_log
           (id, tenant_id, actor_user_id, action, entity, entity_id, data, created_at)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          randomUUID(),
          row.tenantId,
          row.actorUserId ?? null,
          row.action,
          row.entity,
          row.entityId ?? null,
          row.data === undefined ? null : JSON.stringify(row.data),
          new Date(Date.now() - index * 1000),
        ],
      );
    }

    app = createTestApp({ service });
    const ctx = createTestContext({ db: pool, config });
    registerPlatformRoutes(app, ctx);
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

  function tokenFor(user: UserRow): Promise<string> {
    return issueTestToken(service, user);
  }

  it("exports CSV with a header, escaped cells and formula guards", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/platform/audit-logs/export?format=csv",
      headers: auth(adminToken),
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.headers["content-disposition"]).toContain("audit-logs.csv");

    const body = response.body;
    expect(body.startsWith("id,createdAt,actorUserId,action,entity,entityId,data\r\n")).toBe(true);
    expect(body).toContain('"Customer, ""Quoted""\nNext"');
    expect(body).toContain("\"'=SUM(1,2)\"");
    expect(body).toContain("\"'=HYPERLINK(\"\"http://evil\"\")\"");
    expect(body).toContain("'+cmd");
    expect(body).toContain("'-cmd");
    expect(body).toContain("'@cmd");
    expect(body).not.toContain("tenant.only");
  });

  it("exports JSON with the same items as the list endpoint", async () => {
    const list = await app.inject({
      method: "GET",
      url: "/api/v1/platform/audit-logs?limit=200",
      headers: auth(adminToken),
    });
    const exported = await app.inject({
      method: "GET",
      url: "/api/v1/platform/audit-logs/export?format=json",
      headers: auth(adminToken),
    });
    expect(list.statusCode).toBe(200);
    expect(exported.statusCode).toBe(200);
    expect(exported.headers["content-disposition"]).toContain("audit-logs.json");
    expect(exported.json()).toEqual({ items: list.json().items });
  });

  it("rejects unauthenticated and non-admin callers", async () => {
    const anonymous = await app.inject({
      method: "GET",
      url: "/api/v1/platform/audit-logs/export?format=csv",
    });
    expect(anonymous.statusCode).toBe(401);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/platform/audit-logs/export?format=csv",
      headers: auth(staffToken),
    });
    expect(staff.statusCode).toBe(403);
  });

  it("applies the row limit and rejects over-limit exports", async () => {
    const limited = await app.inject({
      method: "GET",
      url: "/api/v1/platform/audit-logs/export?format=csv&entity=limit-test&limit=2",
      headers: auth(adminToken),
    });
    expect(limited.statusCode).toBe(200);
    expect(limited.body.trimEnd().split("\r\n")).toHaveLength(3);

    const tooMany = await app.inject({
      method: "GET",
      url: "/api/v1/platform/audit-logs/export?format=csv&limit=5001",
      headers: auth(adminToken),
    });
    expect(tooMany.statusCode).toBe(422);
    expect(tooMany.json()).toMatchObject({ error: { code: "UNPROCESSABLE" } });
  });

  it("exports /api/v1/audit/export with date, actor and action filters and RFC 4180 CSV", async () => {
    const from = encodeURIComponent(new Date(Date.now() - 60_000).toISOString());
    const to = encodeURIComponent(new Date(Date.now() + 60_000).toISOString());
    const filtered = await app.inject({
      method: "GET",
      url: `/api/v1/audit/export?format=csv&from=${from}&to=${to}&actor=${admin.id}&action=stock`,
      headers: auth(adminToken),
    });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.headers["content-type"]).toContain("text/csv");
    expect(filtered.headers["content-disposition"]).toContain("audit-export.csv");
    expect(filtered.body.startsWith("id,createdAt,actorUserId,action,entity,entityId,data\r\n")).toBe(
      true,
    );
    expect(filtered.body).toContain("stock.receive");
    expect(filtered.body).toContain("\"'=HYPERLINK(\"\"http://evil\"\")\"");
    expect(filtered.body).not.toContain("tenant.only");

    const escaped = await app.inject({
      method: "GET",
      url: `/api/v1/audit/export?format=csv&action=${encodeURIComponent("=SUM")}`,
      headers: auth(adminToken),
    });
    expect(escaped.statusCode).toBe(200);
    expect(escaped.body).toContain('"Customer, ""Quoted""\nNext"');
    expect(escaped.body).toContain("\"'=SUM(1,2)\"");
  });

  it("exports /api/v1/audit/export JSON as an array", async () => {
    const from = encodeURIComponent(new Date(Date.now() - 60_000).toISOString());
    const to = encodeURIComponent(new Date(Date.now() + 60_000).toISOString());
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/audit/export?format=json&from=${from}&to=${to}&actor=${admin.username}&action=stock`,
      headers: auth(adminToken),
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.headers["content-disposition"]).toContain("audit-export.json");
    const items = response.json() as Array<Record<string, unknown>>;
    expect(Array.isArray(items)).toBe(true);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ action: "stock.receive", actorUserId: admin.id });
  });

  it("protects /api/v1/audit/export and rejects over-limit requests", async () => {
    const anonymous = await app.inject({
      method: "GET",
      url: "/api/v1/audit/export?format=csv",
    });
    expect(anonymous.statusCode).toBe(401);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/audit/export?format=csv",
      headers: auth(staffToken),
    });
    expect(staff.statusCode).toBe(403);

    const tooMany = await app.inject({
      method: "GET",
      url: "/api/v1/audit/export?format=csv&limit=10001",
      headers: auth(adminToken),
    });
    expect(tooMany.statusCode).toBe(422);

    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const empty = await app.inject({
      method: "GET",
      url: `/api/v1/audit/export?format=json&from=${tomorrow}&to=${tomorrow}`,
      headers: auth(adminToken),
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual([]);
  });
});
