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
const tenantA = randomUUID();
const tenantB = randomUUID();
const customerA = randomUUID();
const customerB = randomUUID();
let sequence = 0;
let app: FastifyInstance;

const billing = new BillingService(pool, { publish: async () => undefined });

const staff: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const noPermissions: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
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
      `billing outstanding tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();

async function insertInvoice(input: {
  tenantId: string;
  customerId: string;
  currency: string;
  amount: number;
}): Promise<void> {
  const id = randomUUID();
  const index = sequence++;
  const period = `2026-${String((index % 12) + 1).padStart(2, "0")}-${String((index % 27) + 1).padStart(2, "0")}`;
  const statementNo = `ST-2026-${String(index + 1).padStart(6, "0")}`;
  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end, status, currency,
        total_amount, charge_count, locked_at)
     values ($1, $2, $3, $4, $5::date, $5::date, 'LOCKED', $6, $7, 1, now())`,
    [id, input.tenantId, statementNo, input.customerId, period, input.currency, input.amount],
  );
  await pool.query(
    `insert into billing.invoice
       (id, tenant_id, statement_id, statement_no, invoice_no, customer_id, period_start,
        period_end, currency, total_amount)
     values ($1, $2, $3, $4, $5, $6, $7::date, $7::date, $8, $9)`,
    [
      randomUUID(),
      input.tenantId,
      id,
      statementNo,
      `INV-2026-${String(index + 1).padStart(6, "0")}`,
      input.customerId,
      period,
      input.currency,
      input.amount,
    ],
  );
}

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
    clock: { now: () => new Date("2026-12-13T10:00:00.000Z") },
    config: {
      nodeEnv: "test",
      apiPort: 0,
      databaseUrl: connectionString,
      jwtSecret: "test",
      defaultTenantId: tenantA,
      defaultTenantSlug: "test",
      corsOrigins: [],
      publicTrackingEnabled: true,
    },
    ports: {
      billing,
      reference: { next: async () => 1 },
      audit: { record: async () => undefined },
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();

  await insertInvoice({ tenantId: tenantA, customerId: customerA, currency: "CNY", amount: 1000 });
  await insertInvoice({ tenantId: tenantA, customerId: customerA, currency: "CNY", amount: 500 });
  await insertInvoice({ tenantId: tenantA, customerId: customerA, currency: "USD", amount: 2000 });
  await insertInvoice({ tenantId: tenantA, customerId: customerB, currency: "CNY", amount: 300 });
  await insertInvoice({ tenantId: tenantB, customerId: customerA, currency: "CNY", amount: 700 });
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.statement where tenant_id = any($1)", [
      [tenantA, tenantB],
    ]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("customer outstanding", () => {
  it("aggregates issued invoices by currency per tenant and customer", async () => {
    expect(await billing.customerOutstanding(tenantA, customerA)).toEqual([
      { currency: "CNY", amount: 1500 },
      { currency: "USD", amount: 2000 },
    ]);
    expect(await billing.customerOutstanding(tenantA, customerB)).toEqual([
      { currency: "CNY", amount: 300 },
    ]);
    expect(await billing.customerOutstanding(tenantB, customerA)).toEqual([
      { currency: "CNY", amount: 700 },
    ]);
    expect(await billing.customerOutstanding(tenantA, randomUUID())).toEqual([]);
  });

  it("exposes the aggregate through the billing route", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/billing/customers/${customerA}/outstanding`,
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { items: unknown[] }).items).toEqual([
      { currency: "CNY", amount: 1500 },
      { currency: "USD", amount: 2000 },
    ]);

    const empty = await app.inject({
      method: "GET",
      url: `/api/v1/billing/customers/${randomUUID()}/outstanding`,
    });
    expect(empty.statusCode).toBe(200);
    expect((empty.json() as { items: unknown[] }).items).toEqual([]);

    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/billing/customers/not-a-uuid/outstanding",
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("scopes the route to the caller tenant", async () => {
    const otherApp = makeApp({ ...staff, tenantId: tenantB });
    await otherApp.ready();
    const response = await otherApp.inject({
      method: "GET",
      url: `/api/v1/billing/customers/${customerA}/outstanding`,
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { items: unknown[] }).items).toEqual([
      { currency: "CNY", amount: 700 },
    ]);
    await otherApp.close();
  });

  it("aggregates totals beyond 32-bit integer range", async () => {
    const largeCustomer = randomUUID();
    await insertInvoice({
      tenantId: tenantA,
      customerId: largeCustomer,
      currency: "CNY",
      amount: 1_200_000_000,
    });
    await insertInvoice({
      tenantId: tenantA,
      customerId: largeCustomer,
      currency: "CNY",
      amount: 1_100_000_000,
    });

    expect(await billing.customerOutstanding(tenantA, largeCustomer)).toEqual([
      { currency: "CNY", amount: 2_300_000_000 },
    ]);
  });

  it("requires billing:read", async () => {
    const deniedApp = makeApp(noPermissions);
    await deniedApp.ready();
    const response = await deniedApp.inject({
      method: "GET",
      url: `/api/v1/billing/customers/${customerA}/outstanding`,
    });
    expect(response.statusCode).toBe(403);
    await deniedApp.close();
  });
});
