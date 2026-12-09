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
const customerId = randomUUID();
let app: FastifyInstance;
let sequence = 0;
let creditSequence = 0;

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
  permissions: ["billing:read"],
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
      `billing credit note tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
      reference: {
        next: async () => {
          creditSequence += 1;
          return creditSequence;
        },
      },
      audit: { record: async () => undefined },
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

async function insertInvoice(amount: number, currency = "CNY"): Promise<string> {
  sequence += 1;
  const invoiceId = randomUUID();
  const statementId = randomUUID();
  const statementNo = `ST-2026-${String(sequence).padStart(6, "0")}`;
  const invoiceNo = `INV-2026-${String(sequence).padStart(6, "0")}`;
  const periodDate = new Date(Date.UTC(2026, 0, 1 + (sequence % 300))).toISOString().slice(0, 10);
  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end, status, currency,
        total_amount, charge_count, locked_at)
     values ($1, $2, $3, $4, $5, $5, 'LOCKED', $6, $7, 1, '2026-12-01T12:00:00.000Z')`,
    [statementId, tenantId, statementNo, customerId, periodDate, currency, amount],
  );
  await pool.query(
    `insert into billing.invoice
       (id, tenant_id, statement_id, statement_no, invoice_no, customer_id, period_start,
        period_end, status, currency, total_amount, issued_at)
     values ($1, $2, $3, $4, $5, $6, $7, $7, 'ISSUED', $8, $9, '2026-12-01T12:00:00.000Z')`,
    [invoiceId, tenantId, statementId, statementNo, invoiceNo, customerId, periodDate, currency, amount],
  );
  return invoiceId;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterEach(async () => {
  if (!databaseReady) return;
  await pool.query("delete from billing.credit_note where tenant_id = $1", [tenantId]);
  await pool.query("delete from billing.invoice where tenant_id = $1", [tenantId]);
  await pool.query("delete from billing.statement where tenant_id = $1", [tenantId]);
});

afterAll(async () => {
  await app?.close();
  await pool.end();
});

interface CreditNoteResponse {
  id: string;
  invoiceId: string;
  customerId: string;
  amount: { amount: number; currency: string };
  reason: string;
  creditNo: string;
  issuedAt: string;
}

describe.skipIf(!databaseReady)("invoice credit notes", () => {
  it("creates partial and full credits without mutating the invoice", async () => {
    const invoiceId = await insertInvoice(10000);

    const first = await app.inject({
      method: "POST",
      url: `/api/v1/invoices/${invoiceId}/credit-notes`,
      payload: {
        amount: { amount: 3000, currency: "CNY" },
        reason: "Customer overcharged",
      },
    });
    expect(first.statusCode).toBe(201);
    const note = first.json() as CreditNoteResponse;
    expect(note.amount).toEqual({ amount: 3000, currency: "CNY" });
    expect(note.reason).toBe("Customer overcharged");
    expect(note.creditNo).toMatch(/^CN-2026-\d{6}$/);
    expect(note.customerId).toBe(customerId);

    const second = await app.inject({
      method: "POST",
      url: `/api/v1/invoices/${invoiceId}/credit-notes`,
      payload: {
        amount: { amount: 7000, currency: "CNY" },
        reason: "Service failure",
      },
    });
    expect(second.statusCode).toBe(201);

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}/credit-notes`,
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: CreditNoteResponse[] }).items).toHaveLength(2);

    const invoice = await pool.query<{ status: string }>(
      `select status from billing.invoice where tenant_id = $1 and id = $2`,
      [tenantId, invoiceId],
    );
    expect(invoice.rows[0]?.status).toBe("ISSUED");
  });

  it("rejects credits beyond the invoice amount and wrong currencies", async () => {
    const invoiceId = await insertInvoice(10000);

    const over = await app.inject({
      method: "POST",
      url: `/api/v1/invoices/${invoiceId}/credit-notes`,
      payload: { amount: { amount: 10001, currency: "CNY" }, reason: "Too much" },
    });
    expect(over.statusCode).toBe(422);

    const wrongCurrency = await app.inject({
      method: "POST",
      url: `/api/v1/invoices/${invoiceId}/credit-notes`,
      payload: { amount: { amount: 1000, currency: "USD" }, reason: "Wrong currency" },
    });
    expect(wrongCurrency.statusCode).toBe(422);

    const zero = await app.inject({
      method: "POST",
      url: `/api/v1/invoices/${invoiceId}/credit-notes`,
      payload: { amount: { amount: 0, currency: "CNY" }, reason: "Zero" },
    });
    expect(zero.statusCode).toBe(400);
  });

  it("returns 404 for unknown invoices and requires billing:write", async () => {
    const missing = await app.inject({
      method: "POST",
      url: `/api/v1/invoices/${randomUUID()}/credit-notes`,
      payload: { amount: { amount: 100, currency: "CNY" }, reason: "Missing" },
    });
    expect(missing.statusCode).toBe(404);

    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const forbidden = await viewerApp.inject({
      method: "POST",
      url: `/api/v1/invoices/${randomUUID()}/credit-notes`,
      payload: { amount: { amount: 100, currency: "CNY" }, reason: "Denied" },
    });
    expect(forbidden.statusCode).toBe(403);
    await viewerApp.close();
  });

  it("requires a reason and a valid amount", async () => {
    const invoiceId = await insertInvoice(10000);
    const noReason = await app.inject({
      method: "POST",
      url: `/api/v1/invoices/${invoiceId}/credit-notes`,
      payload: { amount: { amount: 1000, currency: "CNY" } },
    });
    expect(noReason.statusCode).toBe(400);

    const badAmount = await app.inject({
      method: "POST",
      url: `/api/v1/invoices/${invoiceId}/credit-notes`,
      payload: { amount: { amount: 1.5, currency: "CNY" }, reason: "Fraction" },
    });
    expect(badAmount.statusCode).toBe(400);
  });
});
