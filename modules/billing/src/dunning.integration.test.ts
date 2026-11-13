import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
const otherTenantId = randomUUID();
const customerId = randomUUID();
let invoiceSequence = 0;
let app: FastifyInstance;
const auditActions: string[] = [];

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const reader: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "staff",
  roles: ["staff"],
  permissions: ["billing:read"],
};

const outsider: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "viewer",
  roles: ["staff"],
  permissions: [],
};

async function prepareDatabase(): Promise<boolean> {
  let client: pg.PoolClient | undefined;
  try {
    client = await pool.connect();
    for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
      await client.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
    return true;
  } catch (error) {
    console.warn(
      `billing dunning tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();

function makeApp(principal: Principal): FastifyInstance {
  const instance = Fastify();
  instance.decorateRequest("principal", null);
  instance.addHook("onRequest", async (request) => {
    request.principal = principal;
  });
  instance.setErrorHandler((rawError, _request, reply) => {
    const error = rawError as Error & { statusCode?: number };
    if (error instanceof AppError) {
      reply.status(error.status).send({ error: { code: error.code, message: error.message } });
      return;
    }
    reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
  });

  const ctx = {
    db: pool,
    events: { publish: async () => undefined },
    clock: { now: () => new Date("2026-12-31T10:00:00.000Z") },
    config: {
      nodeEnv: "test",
      apiPort: 0,
      databaseUrl: connectionString,
      jwtSecret: "test",
      defaultTenantId: tenantId,
      defaultTenantSlug: "test",
      corsOrigins: [],
      publicTrackingEnabled: true,
    },
    ports: {
      billing: new BillingService(pool, { publish: async () => undefined }),
      reference: { next: async () => 1 },
      audit: {
        record: async (input: { action: string }) => {
          auditActions.push(input.action);
        },
      },
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

async function insertInvoice(tenant: string, issuedOn: string): Promise<string> {
  const statementId = randomUUID();
  const invoiceId = randomUUID();
  const dayOffset = invoiceSequence++;
  const { rows } = await pool.query<{ period: string }>(
    `select (date '2026-01-01' + $1::int)::text as period`,
    [dayOffset],
  );
  const period = rows[0]!.period;
  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end, status, currency,
        total_amount, charge_count, locked_at)
     values ($1, $2, $3, $4, $5, $5, 'LOCKED', 'CNY', 1000, 1, now())`,
    [statementId, tenant, `ST-2026-${statementId.slice(0, 8)}`, customerId, period],
  );
  await pool.query(
    `insert into billing.invoice
       (id, tenant_id, statement_id, statement_no, invoice_no, customer_id, period_start,
        period_end, currency, total_amount, issued_at)
     values ($1, $2, $3, $4, $5, $6, $7, $7, 'CNY', 1000, $8)`,
    [
      invoiceId,
      tenant,
      statementId,
      `ST-2026-${statementId.slice(0, 8)}`,
      `INV-${randomUUID()}`,
      customerId,
      period,
      `${issuedOn}T12:00:00.000Z`,
    ],
  );
  return invoiceId;
}

interface PolicyResponse {
  id: string;
  name: string;
  daysOverdue: number;
  action: string;
  active: boolean;
}

interface DueResponse {
  asOf: string;
  rows: Array<{
    invoiceId: string;
    overdueDays: number;
    policy: { id: string; name: string; daysOverdue: number; action: string } | null;
    suggestedAction: string | null;
  }>;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.dunning_policy where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
    await pool.query("delete from billing.statement where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("billing dunning", () => {
  it("creates, lists, updates and archives policies", async () => {
    for (const payload of [
      { name: "Friendly reminder", daysOverdue: 7, action: "NOTE" },
      { name: "Phone call", daysOverdue: 60, action: "CALL" },
      { name: "Email chase", daysOverdue: 30, action: "EMAIL" },
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/billing/dunning-policies",
        payload,
      });
      expect(response.statusCode).toBe(201);
    }
    expect(auditActions).toContain("dunning_policy.create");

    const list = await app.inject({ method: "GET", url: "/api/v1/billing/dunning-policies" });
    expect(list.statusCode).toBe(200);
    const policies = (list.json() as { items: PolicyResponse[] }).items;
    expect(policies.map((policy) => policy.daysOverdue)).toEqual([7, 30, 60]);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/dunning-policies",
      payload: { name: "Email chase", daysOverdue: 45, action: "EMAIL" },
    });
    expect(duplicate.statusCode).toBe(409);

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/dunning-policies/${policies[0]!.id}`,
      payload: { daysOverdue: 10, action: "EMAIL" },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ daysOverdue: 10, action: "EMAIL" });
    expect(auditActions).toContain("dunning_policy.update");

    const archived = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/dunning-policies/${policies[2]!.id}/archive`,
    });
    expect(archived.statusCode).toBe(200);
    expect((archived.json() as PolicyResponse).active).toBe(false);
    expect(auditActions).toContain("dunning_policy.archive");

    const missing = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/dunning-policies/${randomUUID()}`,
      payload: { action: "CALL" },
    });
    expect(missing.statusCode).toBe(404);

    const missingArchive = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/dunning-policies/${randomUUID()}/archive`,
    });
    expect(missingArchive.statusCode).toBe(404);
  });

  it("validates policy input and permissions", async () => {
    const negative = await app.inject({
      method: "POST",
      url: "/api/v1/billing/dunning-policies",
      payload: { name: "Bad", daysOverdue: -1, action: "NOTE" },
    });
    expect(negative.statusCode).toBe(400);

    const badAction = await app.inject({
      method: "POST",
      url: "/api/v1/billing/dunning-policies",
      payload: { name: "Bad", daysOverdue: 1, action: "SMS" },
    });
    expect(badAction.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/dunning-policies/${randomUUID()}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const readerApp = makeApp(reader);
    await readerApp.ready();
    const list = await readerApp.inject({
      method: "GET",
      url: "/api/v1/billing/dunning-policies",
    });
    expect(list.statusCode).toBe(200);
    const create = await readerApp.inject({
      method: "POST",
      url: "/api/v1/billing/dunning-policies",
      payload: { name: "Nope", daysOverdue: 1, action: "NOTE" },
    });
    expect(create.statusCode).toBe(403);
    await readerApp.close();

    const outsiderApp = makeApp(outsider);
    await outsiderApp.ready();
    const forbidden = await outsiderApp.inject({
      method: "GET",
      url: "/api/v1/billing/dunning/due",
    });
    expect(forbidden.statusCode).toBe(403);
    await outsiderApp.close();
  });

  it("lists overdue invoices with the largest applicable policy", async () => {
    await pool.query("update billing.dunning_policy set active = true where tenant_id = $1", [
      tenantId,
    ]);
    const recent = await insertInvoice(tenantId, "2026-12-20");
    const medium = await insertInvoice(tenantId, "2026-11-20");
    const old = await insertInvoice(tenantId, "2026-10-01");
    await insertInvoice(tenantId, "2026-12-31");
    const future = await insertInvoice(tenantId, "2027-01-05");
    await insertInvoice(otherTenantId, "2026-10-01");

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/billing/dunning/due?asOf=2026-12-31",
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as DueResponse;
    expect(body.asOf).toBe("2026-12-31");

    const byId = new Map(body.rows.map((row) => [row.invoiceId, row]));
    expect(byId.has(future)).toBe(false);
    expect(byId.size).toBe(3);

    expect(byId.get(recent)).toMatchObject({
      overdueDays: 11,
      suggestedAction: "EMAIL",
      policy: { daysOverdue: 10, action: "EMAIL" },
    });
    expect(byId.get(medium)).toMatchObject({
      overdueDays: 41,
      suggestedAction: "EMAIL",
      policy: { daysOverdue: 30, action: "EMAIL" },
    });
    expect(byId.get(old)).toMatchObject({
      overdueDays: 91,
      suggestedAction: "CALL",
      policy: { daysOverdue: 60, action: "CALL" },
    });
  });

  it("returns overdue invoices without a policy and ignores archived policies", async () => {
    const invoiceId = await insertInvoice(tenantId, "2026-12-01");
    await pool.query("update billing.dunning_policy set active = false where tenant_id = $1", [
      tenantId,
    ]);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/billing/dunning/due?asOf=2026-12-31",
    });
    expect(response.statusCode).toBe(200);
    const row = (response.json() as DueResponse).rows.find((item) => item.invoiceId === invoiceId);
    expect(row).toMatchObject({ overdueDays: 30, policy: null, suggestedAction: null });
  });

  it("scopes policies and invoices to the tenant", async () => {
    await pool.query("delete from billing.dunning_policy where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
    await pool.query("delete from billing.statement where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
    const own = await insertInvoice(tenantId, "2026-11-01");
    const foreign = await insertInvoice(otherTenantId, "2026-10-01");

    const otherApp = makeApp({ ...staff, tenantId: otherTenantId });
    await otherApp.ready();
    const otherCreated = await otherApp.inject({
      method: "POST",
      url: "/api/v1/billing/dunning-policies",
      payload: { name: "Weight based", daysOverdue: 1, action: "NOTE" },
    });
    expect(otherCreated.statusCode).toBe(201);

    await app.inject({
      method: "POST",
      url: "/api/v1/billing/dunning-policies",
      payload: { name: "Weight based", daysOverdue: 1, action: "NOTE" },
    });
    const ownPolicies = await app.inject({
      method: "GET",
      url: "/api/v1/billing/dunning-policies",
    });
    expect((ownPolicies.json() as { items: PolicyResponse[] }).items).toHaveLength(1);

    const ownDue = await app.inject({
      method: "GET",
      url: "/api/v1/billing/dunning/due?asOf=2026-12-31",
    });
    const ownRows = (ownDue.json() as DueResponse).rows;
    expect(ownRows.every((row) => row.invoiceId === own)).toBe(true);
    expect(ownRows[0]!.suggestedAction).toBe("NOTE");

    const otherDue = await otherApp.inject({
      method: "GET",
      url: "/api/v1/billing/dunning/due?asOf=2026-12-31",
    });
    expect((otherDue.json() as DueResponse).rows.map((row) => row.invoiceId)).toEqual([foreign]);
    await otherApp.close();
  });
});
