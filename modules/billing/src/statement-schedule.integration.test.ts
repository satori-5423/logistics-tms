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
const customerA = randomUUID();
const customerB = randomUUID();
const customerC = randomUUID();
const knownCustomers = new Set<string>([customerA, customerB, customerC]);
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
      `billing statement schedule tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    clock: { now: () => new Date("2026-12-05T10:00:00.000Z") },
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
      mdm: {
        getCustomer: async (_tenant: string, id: string) =>
          knownCustomers.has(id) ? { id } : null,
        customerNames: async () => new Map(),
      },
      transport: { getByWaybillNo: async () => null },
      orders: { getOrderCustomer: async () => null },
      outbound: { next: async () => 1 },
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

async function insertCharge(input: {
  tenantId: string;
  customerId: string;
  createdAt: string;
  amount?: number;
  currency?: string;
}): Promise<void> {
  await pool.query(
    `insert into billing.charge
       (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency, created_at)
     values ($1, $2, $3, $4, $5, 'Freight', $6, $7, $8)`,
    [
      randomUUID(),
      input.tenantId,
      input.customerId,
      randomUUID(),
      `WB-${randomUUID()}`,
      input.amount ?? 1000,
      input.currency ?? "CNY",
      input.createdAt,
    ],
  );
}

interface ScheduleResponse {
  id: string;
  customerId: string | null;
  cadence: string;
  nextRunOn: string;
  active: boolean;
}

interface RunResponse {
  asOf: string;
  generated: number;
  skipped: number;
  results: Array<{
    scheduleId: string;
    customerId: string | null;
    cadence: string;
    periodStart: string;
    periodEnd: string;
    nextRunOn: string;
    generated: number;
    skipped: Array<{ customerId: string | null; currency: string | null; reason: string }>;
  }>;
}

async function createSchedule(payload: Record<string, unknown>): Promise<ScheduleResponse> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/billing/statement-schedules",
    payload,
  });
  expect(response.statusCode).toBe(201);
  return response.json() as ScheduleResponse;
}

async function scheduleState(id: string): Promise<{ nextRunOn: string; active: boolean }> {
  const { rows } = await pool.query<{ next_run_on: string; active: boolean }>(
    `select next_run_on::text as next_run_on, active
       from billing.statement_schedule where tenant_id = $1 and id = $2`,
    [tenantId, id],
  );
  return { nextRunOn: rows[0]!.next_run_on, active: rows[0]!.active };
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.statement_schedule where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
    await pool.query("delete from billing.statement where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
    await pool.query("delete from billing.charge where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("billing statement schedules", () => {
  it("creates, lists, updates and archives schedules", async () => {
    const monthly = await createSchedule({
      customerId: customerA,
      cadence: "MONTHLY",
      nextRunOn: "2026-12-01",
    });
    expect(monthly).toMatchObject({
      customerId: customerA,
      cadence: "MONTHLY",
      nextRunOn: "2026-12-01",
      active: true,
    });
    expect(auditActions).toContain("statement_schedule.create");

    const allCustomers = await createSchedule({
      cadence: "WEEKLY",
      nextRunOn: "2026-12-07",
    });
    expect(allCustomers.customerId).toBeNull();

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/statement-schedules",
      payload: { customerId: customerA, cadence: "MONTHLY", nextRunOn: "2027-01-01" },
    });
    expect(duplicate.statusCode).toBe(409);

    const duplicateAll = await app.inject({
      method: "POST",
      url: "/api/v1/billing/statement-schedules",
      payload: { cadence: "WEEKLY", nextRunOn: "2027-01-01" },
    });
    expect(duplicateAll.statusCode).toBe(409);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/billing/statement-schedules",
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: ScheduleResponse[] }).items).toHaveLength(2);

    const unknownCustomer = await app.inject({
      method: "POST",
      url: "/api/v1/billing/statement-schedules",
      payload: { customerId: randomUUID(), cadence: "MONTHLY", nextRunOn: "2026-12-01" },
    });
    expect(unknownCustomer.statusCode).toBe(404);

    const badCadence = await app.inject({
      method: "POST",
      url: "/api/v1/billing/statement-schedules",
      payload: { cadence: "DAILY", nextRunOn: "2026-12-01" },
    });
    expect(badCadence.statusCode).toBe(400);

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/statement-schedules/${allCustomers.id}`,
      payload: { cadence: "MONTHLY", nextRunOn: "2026-11-01" },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ cadence: "MONTHLY", nextRunOn: "2026-11-01" });
    expect(auditActions).toContain("statement_schedule.update");

    const emptyUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/statement-schedules/${allCustomers.id}`,
      payload: {},
    });
    expect(emptyUpdate.statusCode).toBe(400);

    const unknownUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/statement-schedules/${allCustomers.id}`,
      payload: { customerId: randomUUID() },
    });
    expect(unknownUpdate.statusCode).toBe(404);

    const archived = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/statement-schedules/${allCustomers.id}/archive`,
    });
    expect(archived.statusCode).toBe(200);
    expect((archived.json() as ScheduleResponse).active).toBe(false);
    expect(auditActions).toContain("statement_schedule.archive");

    const missing = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/statement-schedules/${randomUUID()}/archive`,
    });
    expect(missing.statusCode).toBe(404);

    const readerApp = makeApp(reader);
    await readerApp.ready();
    const read = await readerApp.inject({
      method: "GET",
      url: "/api/v1/billing/statement-schedules",
    });
    expect(read.statusCode).toBe(200);
    const write = await readerApp.inject({
      method: "POST",
      url: "/api/v1/billing/statement-schedules",
      payload: { cadence: "MONTHLY", nextRunOn: "2026-12-01" },
    });
    expect(write.statusCode).toBe(403);
    await readerApp.close();

    const outsiderApp = makeApp(outsider);
    await outsiderApp.ready();
    const forbidden = await outsiderApp.inject({
      method: "GET",
      url: "/api/v1/billing/statement-schedules",
    });
    expect(forbidden.statusCode).toBe(403);
    await outsiderApp.close();
  });

  it("generates due drafts, skips empty customers and advances cadence", async () => {
    await pool.query("delete from billing.statement_schedule where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.statement where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.charge where tenant_id = $1", [tenantId]);

    await insertCharge({ tenantId, customerId: customerA, createdAt: "2026-11-10T12:00:00.000Z" });
    await insertCharge({ tenantId, customerId: customerB, createdAt: "2026-10-10T12:00:00.000Z" });

    const sA = await createSchedule({
      customerId: customerA,
      cadence: "MONTHLY",
      nextRunOn: "2026-12-01",
    });
    const sAll = await createSchedule({ cadence: "MONTHLY", nextRunOn: "2026-11-01" });
    const sC = await createSchedule({
      customerId: customerC,
      cadence: "MONTHLY",
      nextRunOn: "2026-12-01",
    });
    const sFuture = await createSchedule({
      customerId: customerB,
      cadence: "WEEKLY",
      nextRunOn: "2027-01-01",
    });
    const sInactive = await createSchedule({
      customerId: customerA,
      cadence: "WEEKLY",
      nextRunOn: "2025-01-01",
      active: false,
    });

    const run = await app.inject({
      method: "POST",
      url: "/api/v1/billing/statement-schedules/generate-due?asOf=2026-12-05",
    });
    expect(run.statusCode).toBe(200);
    const report = run.json() as RunResponse;
    expect(report).toMatchObject({ asOf: "2026-12-05", generated: 2, skipped: 1 });
    expect(report.results).toHaveLength(3);
    expect(auditActions).toContain("statement_schedule.generate");

    const aResult = report.results.find((result) => result.scheduleId === sA.id)!;
    expect(aResult).toMatchObject({
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      nextRunOn: "2027-01-01",
      generated: 1,
    });

    const allResult = report.results.find((result) => result.scheduleId === sAll.id)!;
    expect(allResult).toMatchObject({
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
      nextRunOn: "2026-12-01",
      generated: 1,
    });

    const cResult = report.results.find((result) => result.scheduleId === sC.id)!;
    expect(cResult.generated).toBe(0);
    expect(cResult.skipped).toEqual([
      { customerId: customerC, currency: null, reason: "no charges for period" },
    ]);

    const statements = await pool.query<{
      customer_id: string;
      period_start: string;
      period_end: string;
      currency: string;
      total_amount: number;
      charge_count: number;
      status: string;
    }>(
      `select customer_id, period_start::text as period_start, period_end::text as period_end,
              currency, total_amount, charge_count, status
         from billing.statement where tenant_id = $1
        order by period_start, customer_id`,
      [tenantId],
    );
    expect(statements.rows).toEqual([
      {
        customer_id: customerB,
        period_start: "2026-10-01",
        period_end: "2026-10-31",
        currency: "CNY",
        total_amount: 1000,
        charge_count: 1,
        status: "DRAFT",
      },
      {
        customer_id: customerA,
        period_start: "2026-11-01",
        period_end: "2026-11-30",
        currency: "CNY",
        total_amount: 1000,
        charge_count: 1,
        status: "DRAFT",
      },
    ]);

    expect(await scheduleState(sA.id)).toEqual({ nextRunOn: "2027-01-01", active: true });
    expect(await scheduleState(sAll.id)).toEqual({ nextRunOn: "2026-12-01", active: true });
    expect(await scheduleState(sC.id)).toEqual({ nextRunOn: "2027-01-01", active: true });
    expect(await scheduleState(sFuture.id)).toEqual({ nextRunOn: "2027-01-01", active: true });
    expect(await scheduleState(sInactive.id)).toEqual({ nextRunOn: "2025-01-01", active: false });

    const secondRun = await app.inject({
      method: "POST",
      url: "/api/v1/billing/statement-schedules/generate-due?asOf=2026-12-05",
    });
    expect(secondRun.statusCode).toBe(200);
    expect(secondRun.json()).toMatchObject({ generated: 1, skipped: 0 });
    expect(await scheduleState(sAll.id)).toEqual({ nextRunOn: "2027-01-01", active: true });

    const afterSecond = await pool.query<{ count: number }>(
      `select count(*)::int as count from billing.statement where tenant_id = $1`,
      [tenantId],
    );
    expect(afterSecond.rows[0]!.count).toBe(2);
  });

  it("keeps schedules and statements scoped to the tenant", async () => {
    await pool.query("delete from billing.statement_schedule where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.statement where tenant_id = $1", [tenantId]);
    await pool.query("delete from billing.charge where tenant_id = $1", [tenantId]);

    const otherSchedule = await pool.query<{ id: string }>(
      `insert into billing.statement_schedule
         (id, tenant_id, customer_id, cadence, next_run_on)
       values ($1, $2, $3, 'MONTHLY', '2026-12-01')
       returning id`,
      [randomUUID(), otherTenantId, customerA],
    );
    await insertCharge({
      tenantId: otherTenantId,
      customerId: customerA,
      createdAt: "2026-11-10T12:00:00.000Z",
    });

    const run = await app.inject({
      method: "POST",
      url: "/api/v1/billing/statement-schedules/generate-due?asOf=2026-12-05",
    });
    expect(run.statusCode).toBe(200);
    expect(run.json()).toMatchObject({ generated: 0, skipped: 0, results: [] });

    const otherState = await pool.query<{ next_run_on: string }>(
      `select next_run_on::text as next_run_on from billing.statement_schedule
        where tenant_id = $1 and id = $2`,
      [otherTenantId, otherSchedule.rows[0]!.id],
    );
    expect(otherState.rows[0]!.next_run_on).toBe("2026-12-01");

    const otherStatements = await pool.query<{ count: number }>(
      `select count(*)::int as count from billing.statement where tenant_id = $1`,
      [otherTenantId],
    );
    expect(otherStatements.rows[0]!.count).toBe(0);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/billing/statement-schedules",
    });
    expect((list.json() as { items: ScheduleResponse[] }).items).toEqual([]);
  });
});
