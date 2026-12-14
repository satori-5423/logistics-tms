import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerReportingRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("reporting definitions", () => {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const orders = {
    a: "11111111-1111-4111-8111-111111111111",
    b: "22222222-2222-4222-8222-222222222222",
  };
  const auditEntries: Array<{ action: string; entityId?: string }> = [];
  let app: FastifyInstance;

  const adminA: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "admin-a",
    roles: ["admin"],
    permissions: [
      "reporting:read",
      "reporting:write",
      "platform:admin",
      "billing:read",
      "billing:write",
      "mdm:read",
      "mdm:write",
      "orders:read",
      "orders:write",
      "warehouse:read",
      "warehouse:write",
      "transport:read",
      "transport:write",
      "tracking:read",
      "tracking:write",
      "files:read",
      "files:write",
      "driver:read",
      "driver:write",
      "support:read",
      "support:write",
    ],
  };
  const readerA: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "reader-a",
    roles: ["staff"],
    permissions: ["reporting:read"],
  };
  const adminB: Principal = {
    userId: randomUUID(),
    tenantId: otherTenantId,
    username: "admin-b",
    roles: ["admin"],
    permissions: ["reporting:read", "reporting:write"],
  };
  const tokens = new Map<string, Principal>([
    ["admin-a", adminA],
    ["reader-a", readerA],
    ["admin-b", adminB],
  ]);

  beforeAll(async () => {
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    const warehouseId = randomUUID();
    for (const [orderId, customerId, tenant] of [
      [orders.a, customerA, tenantId],
      [orders.b, customerB, tenantId],
    ] as const) {
      await pool.query(
        `insert into reporting.order_fact
           (tenant_id, order_id, customer_id, reference, warehouse_id, created_at,
            shipped_at, delivered_at, origin_city, destination_city)
         values ($1, $2, $3, $4, $5, '2026-12-01T02:00:00Z'::timestamptz,
                 '2026-12-01T12:00:00Z'::timestamptz, '2026-12-02T03:00:00Z'::timestamptz,
                 'Shanghai', 'Osaka')`,
        [tenant, orderId, customerId, `ORD-${orderId.slice(0, 4)}`, warehouseId],
      );
    }
    await pool.query(
      `insert into reporting.revenue_fact (tenant_id, charge_id, order_id, amount, currency, occurred_at)
       values ($1, $2, $3, 1250, 'CNY', '2026-12-02T03:00:00Z'::timestamptz)`,
      [tenantId, randomUUID(), orders.a],
    );

    const ctx = {
      db: pool,
      config: { defaultTenantId: tenantId },
      events: { publish: async () => undefined },
      clock: { now: () => new Date("2026-12-16T00:00:00.000Z") },
      ports: {
        audit: {
          record: async (entry: { action: string; entityId?: string }) => {
            auditEntries.push(entry);
          },
        },
        mdm: {
          customerNames: async (_tenant: string, ids: string[]) =>
            new Map(ids.map((id) => [id, `Customer ${id.slice(0, 4)}`])),
          warehouseNames: async (_tenant: string, ids: string[]) =>
            new Map(ids.map((id) => [id, `Warehouse ${id.slice(0, 4)}`])),
        },
      },
    } as unknown as ModuleContext;

    app = Fastify({ logger: false });
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      const token = request.headers["x-test-token"];
      if (typeof token === "string") request.principal = tokens.get(token) ?? null;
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
    registerReportingRoutes(app, ctx);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await pool.query("delete from reporting.report_definition where tenant_id = any($1::uuid[])", [
      [tenantId, otherTenantId],
    ]);
    await pool.query("delete from reporting.revenue_fact where tenant_id = any($1::uuid[])", [
      [tenantId, otherTenantId],
    ]);
    await pool.query("delete from reporting.order_fact where tenant_id = any($1::uuid[])", [
      [tenantId, otherTenantId],
    ]);
    await pool.end();
  });

  function headers(token: string) {
    return { "x-test-token": token };
  }

  async function createDefinition(body: Record<string, unknown>, token = "admin-a") {
    return app.inject({
      method: "POST",
      url: "/api/v1/reporting/definitions",
      headers: headers(token),
      payload: body,
    });
  }

  it("creates definitions with defaults, validates combinations, and audits", async () => {
    const created = await createDefinition({
      name: "Customer revenue",
      description: "Monthly revenue by customer",
      source: "summary",
    });
    expect(created.statusCode).toBe(201);
    const definition = created.json();
    expect(definition).toMatchObject({
      name: "Customer revenue",
      description: "Monthly revenue by customer",
      source: "summary",
      groupBy: "customer",
      createdBy: adminA.userId,
    });
    expect(auditEntries.at(-1)).toMatchObject({
      action: "reporting.definition.create",
      entityId: definition.id,
    });

    const badGroup = await createDefinition({
      name: "Bad group",
      source: "operations",
      groupBy: "route",
    });
    expect(badGroup.statusCode).toBe(400);
    const missing = await createDefinition({ name: "", source: "summary" });
    expect(missing.statusCode).toBe(400);
    const duplicate = await createDefinition({ name: "Customer revenue", source: "summary" });
    expect(duplicate.statusCode).toBe(409);

    const otherTenant = await createDefinition(
      { name: "Customer revenue", source: "summary", groupBy: "day" },
      "admin-b",
    );
    expect(otherTenant.statusCode).toBe(201);
  });

  it("lists definitions tenant-scoped and supports patch/delete", async () => {
    const list = await app.inject({
      method: "GET",
      url: "/api/v1/reporting/definitions",
      headers: headers("reader-a"),
    });
    expect(list.statusCode).toBe(200);
    const items = list.json().items as Array<{ id: string; name: string }>;
    expect(items.map((item) => item.name)).toEqual(["Customer revenue"]);

    const otherList = await app.inject({
      method: "GET",
      url: "/api/v1/reporting/definitions",
      headers: headers("admin-b"),
    });
    expect(otherList.json().items).toHaveLength(1);

    const id = items[0]!.id;
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/v1/reporting/definitions/${id}`,
      headers: headers("admin-a"),
      payload: { name: "Renamed", description: null, source: "kpi", groupBy: "warehouse" },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({
      id,
      name: "Renamed",
      description: null,
      source: "kpi",
      groupBy: "warehouse",
    });
    const badPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/reporting/definitions/${id}`,
      headers: headers("admin-a"),
      payload: { source: "summary", groupBy: "warehouse" },
    });
    expect(badPatch.statusCode).toBe(400);

    const crossTenant = await app.inject({
      method: "PATCH",
      url: `/api/v1/reporting/definitions/${id}`,
      headers: headers("admin-b"),
      payload: { name: "Nope" },
    });
    expect(crossTenant.statusCode).toBe(404);
    const invalidId = await app.inject({
      method: "DELETE",
      url: "/api/v1/reporting/definitions/not-a-uuid",
      headers: headers("admin-a"),
    });
    expect(invalidId.statusCode).toBe(404);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/reporting/definitions/${id}`,
      headers: headers("admin-a"),
    });
    expect(deleted.statusCode).toBe(200);
    expect(auditEntries.some((entry) => entry.action === "reporting.definition.delete")).toBe(true);
    const deletedAgain = await app.inject({
      method: "DELETE",
      url: `/api/v1/reporting/definitions/${id}`,
      headers: headers("admin-a"),
    });
    expect(deletedAgain.statusCode).toBe(404);
  });

  it("runs saved definitions for each source and enforces permissions", async () => {
    const created = await createDefinition({
      name: "Ops by warehouse",
      source: "operations",
      groupBy: "warehouse",
    });
    const id = created.json().id as string;
    const ran = await app.inject({
      method: "POST",
      url: `/api/v1/reporting/definitions/${id}/run`,
      headers: headers("reader-a"),
      payload: { from: "2026-12-01", to: "2026-12-31" },
    });
    expect(ran.statusCode).toBe(200);
    expect(ran.json().definition).toMatchObject({ id, source: "operations" });
    expect(ran.json().report.rows).toHaveLength(1);
    expect(ran.json().report.rows[0]).toMatchObject({ orderCount: 2, shippedCount: 2 });

    const badRange = await app.inject({
      method: "POST",
      url: `/api/v1/reporting/definitions/${id}/run`,
      headers: headers("reader-a"),
      payload: { from: "2026-12-31", to: "2026-12-01" },
    });
    expect(badRange.statusCode).toBe(400);

    const forbiddenCreate = await createDefinition(
      { name: "Reader cannot create", source: "summary" },
      "reader-a",
    );
    expect(forbiddenCreate.statusCode).toBe(403);
    const forbiddenDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/reporting/definitions/${id}`,
      headers: headers("reader-a"),
    });
    expect(forbiddenDelete.statusCode).toBe(403);
    const anonymous = await app.inject({
      method: "GET",
      url: "/api/v1/reporting/definitions",
    });
    expect(anonymous.statusCode).toBe(401);

    const summaryDef = await createDefinition({
      name: "Summary by customer",
      source: "summary",
      groupBy: "customer",
    });
    const summaryRun = await app.inject({
      method: "POST",
      url: `/api/v1/reporting/definitions/${summaryDef.json().id}/run`,
      headers: headers("reader-a"),
      payload: { from: "2026-12-01", to: "2026-12-31", customerId: customerA },
    });
    expect(summaryRun.statusCode).toBe(200);
    expect(summaryRun.json().report.rows).toHaveLength(1);
    expect(summaryRun.json().report.rows[0]).toMatchObject({
      key: customerA,
      revenueAmount: 1250,
    });
  });
});
