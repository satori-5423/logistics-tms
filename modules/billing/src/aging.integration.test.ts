import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenantId = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();

let app: FastifyInstance;
let sequence = 0;

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const viewer: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "staff",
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
      `billing aging tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    clock: { now: () => new Date("2026-12-09T10:00:00.000Z") },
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
      audit: { record: async () => undefined },
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

async function insertInvoice(input: {
  customerId: string;
  currency?: string;
  amount: number;
  issuedAt: string;
}): Promise<void> {
  sequence += 1;
  const statementId = randomUUID();
  const statementNo = `ST-2026-${String(sequence).padStart(6, "0")}`;
  const invoiceNo = `INV-2026-${String(sequence).padStart(6, "0")}`;
  const currency = input.currency ?? "CNY";
  const periodDate = new Date(Date.UTC(2026, 0, 1 + (sequence % 300))).toISOString().slice(0, 10);
  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end, status, currency,
        total_amount, charge_count, locked_at)
     values ($1, $2, $3, $4, $8, $8, 'LOCKED', $5, $6, 1, $7)`,
    [statementId, tenantId, statementNo, input.customerId, currency, input.amount, input.issuedAt, periodDate],
  );
  await pool.query(
    `insert into billing.invoice
       (id, tenant_id, statement_id, statement_no, invoice_no, customer_id, period_start,
        period_end, status, currency, total_amount, issued_at)
     values ($1, $2, $3, $4, $5, $6, $10, $10, 'ISSUED', $7, $8, $9)`,
    [
      randomUUID(),
      tenantId,
      statementId,
      statementNo,
      invoiceNo,
      input.customerId,
      currency,
      input.amount,
      input.issuedAt,
      periodDate,
    ],
  );
}

async function insertLockedStatement(input: {
  customerId: string;
  currency?: string;
  amount: number;
  lockedAt: string;
}): Promise<void> {
  sequence += 1;
  const periodDate = new Date(Date.UTC(2026, 0, 1 + (sequence % 300))).toISOString().slice(0, 10);
  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end, status, currency,
        total_amount, charge_count, locked_at)
     values ($1, $2, $3, $4, $8, $8, 'LOCKED', $5, $6, 1, $7)`,
    [
      randomUUID(),
      tenantId,
      `ST-2026-${String(sequence).padStart(6, "0")}`,
      input.customerId,
      input.currency ?? "CNY",
      input.amount,
      input.lockedAt,
      periodDate,
    ],
  );
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterEach(async () => {
  if (!databaseReady) return;
  await pool.query("delete from billing.invoice where tenant_id = $1", [tenantId]);
  await pool.query("delete from billing.statement where tenant_id = $1", [tenantId]);
});

afterAll(async () => {
  await app?.close();
  await pool.end();
});

interface AgingResponse {
  asOf: string;
  netDays: number;
  rows: Array<{
    customerId: string;
    currency: string;
    days0To30: number;
    days31To60: number;
    days61To90: number;
    daysOver90: number;
    total: number;
  }>;
}

describe.skipIf(!databaseReady)("GET /api/v1/billing/aging", () => {
  it("buckets receivables on boundary days and excludes future invoices", async () => {
    await insertInvoice({ customerId: customerA, amount: 100, issuedAt: "2026-12-01T12:00:00.000Z" });
    await insertInvoice({ customerId: customerA, amount: 200, issuedAt: "2026-11-30T12:00:00.000Z" });
    await insertInvoice({ customerId: customerA, amount: 300, issuedAt: "2026-10-31T12:00:00.000Z" });
    await insertInvoice({ customerId: customerA, amount: 400, issuedAt: "2026-10-02T12:00:00.000Z" });
    await insertInvoice({ customerId: customerA, amount: 500, issuedAt: "2026-10-01T12:00:00.000Z" });
    await insertInvoice({ customerId: customerA, amount: 999, issuedAt: "2027-01-01T12:00:00.000Z" });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/billing/aging?asOf=2026-12-31",
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as AgingResponse;
    expect(body.asOf).toBe("2026-12-31");
    expect(body.netDays).toBe(30);
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toEqual({
      customerId: customerA,
      currency: "CNY",
      days0To30: 100,
      days31To60: 200,
      days61To90: 700,
      daysOver90: 500,
      total: 1500,
    });
  });

  it("groups by customer and currency", async () => {
    await insertInvoice({ customerId: customerA, amount: 1000, issuedAt: "2026-12-01T12:00:00.000Z" });
    await insertInvoice({
      customerId: customerB,
      currency: "USD",
      amount: 2500,
      issuedAt: "2026-12-01T12:00:00.000Z",
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/billing/aging?asOf=2026-12-09",
    });
    const body = response.json() as AgingResponse;
    const byKey = new Map(body.rows.map((row) => [`${row.customerId}:${row.currency}`, row]));
    expect(byKey.get(`${customerA}:CNY`)).toMatchObject({
      days0To30: 1000,
      total: 1000,
    });
    expect(byKey.get(`${customerB}:USD`)).toMatchObject({
      days0To30: 2500,
      total: 2500,
    });
    expect(body.rows).toHaveLength(2);
  });

  it("includes locked statements without invoices and does not double count invoiced statements", async () => {
    await insertInvoice({ customerId: customerA, amount: 1000, issuedAt: "2026-12-01T12:00:00.000Z" });
    await insertLockedStatement({ customerId: customerA, amount: 400, lockedAt: "2026-12-01T12:00:00.000Z" });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/billing/aging?asOf=2026-12-09",
    });
    const body = response.json() as AgingResponse;
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]?.days0To30).toBe(1400);
    expect(body.rows[0]?.total).toBe(1400);
  });

  it("defaults asOf to today, validates the date and requires billing:read", async () => {
    const defaulted = await app.inject({ method: "GET", url: "/api/v1/billing/aging" });
    expect(defaulted.statusCode).toBe(200);
    expect((defaulted.json() as AgingResponse).asOf).toBe("2026-12-09");

    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/billing/aging?asOf=not-a-date",
    });
    expect(invalid.statusCode).toBe(400);

    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const forbidden = await viewerApp.inject({ method: "GET", url: "/api/v1/billing/aging" });
    expect(forbidden.statusCode).toBe(403);
    await viewerApp.close();
  });
});
