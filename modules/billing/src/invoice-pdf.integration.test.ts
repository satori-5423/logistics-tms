import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import { PDFDocument } from "pdf-lib";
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
const otherCustomerId = randomUUID();
let app: FastifyInstance;
let sequence = 0;

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const staffWithoutBilling: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "viewer",
  roles: ["staff"],
  permissions: [],
};

function customerPrincipal(customer: string): Principal {
  return {
    userId: randomUUID(),
    tenantId,
    username: "customer",
    roles: ["customer"],
    permissions: [],
    customerId: customer,
  };
}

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
      `billing invoice pdf tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    clock: { now: () => new Date("2026-12-01T10:00:00.000Z") },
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
      mdm: {
        getCustomer: async (_tenant: string, id: string) => ({ id }),
        customerNames: async (_tenant: string, ids: string[]) =>
          new Map(ids.map((id) => [id, "Acme Logistics"])),
      },
      transport: { getByWaybillNo: async () => null },
      orders: { getOrderCustomer: async () => null },
    },
  } as unknown as ModuleContext;

  registerBillingRoutes(instance, ctx);
  return instance;
}

async function insertInvoice(
  tenant: string,
  customer: string,
  label: string,
  name = "Acme Logistics",
): Promise<string> {
  const statementId = randomUUID();
  const invoiceId = randomUUID();
  const index = sequence++;
  const period = `2026-${String((index % 12) + 1).padStart(2, "0")}-01`;
  const periodEnd = `2026-${String((index % 12) + 1).padStart(2, "0")}-28`;
  const statementNo = `ST-2026-${String(index + 1).padStart(6, "0")}`;

  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end, status, currency,
        total_amount, charge_count, locked_at)
     values ($1, $2, $3, $4, $5, $6, 'LOCKED', 'CNY', 2000, 2, now())`,
    [statementId, tenant, statementNo, customer, period, periodEnd],
  );
  await pool.query(
    `insert into billing.invoice
       (id, tenant_id, statement_id, statement_no, invoice_no, customer_id, period_start,
        period_end, currency, total_amount, issued_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'CNY', 2000, '2026-12-01T10:00:00.000Z')`,
    [
      invoiceId,
      tenant,
      statementId,
      statementNo,
      `INV-${label}-${index + 1}`,
      customer,
      period,
      periodEnd,
    ],
  );
  for (const amount of [1200, 800]) {
    await pool.query(
      `insert into billing.statement_line
         (id, tenant_id, statement_id, charge_id, order_id, waybill_no, description,
          amount, currency, charge_created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'CNY', '2026-11-10T12:00:00.000Z')`,
      [
        randomUUID(),
        tenant,
        statementId,
        randomUUID(),
        randomUUID(),
        `WB-${randomUUID().slice(0, 8)}`,
        `${name} freight`,
        amount,
      ],
    );
  }
  return invoiceId;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.statement where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("invoice PDF", () => {
  it("streams an A4 PDF with attachment headers", async () => {
    const invoiceId = await insertInvoice(tenantId, customerId, "ACME");
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}/pdf`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(response.headers["content-disposition"]).toMatch(
      /^attachment; filename="INV-ACME-\d+\.pdf"$/,
    );
    const body = response.rawPayload;
    expect(body.subarray(0, 5).toString()).toBe("%PDF-");

    const loaded = await PDFDocument.load(body);
    expect(loaded.getPageCount()).toBe(1);
  });

  it("allows the owning customer and hides other customers", async () => {
    const invoiceId = await insertInvoice(tenantId, customerId, "OWNED");

    const ownerApp = makeApp(customerPrincipal(customerId));
    await ownerApp.ready();
    const owner = await ownerApp.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}/pdf`,
    });
    expect(owner.statusCode).toBe(200);
    expect(owner.headers["content-type"]).toBe("application/pdf");
    await ownerApp.close();

    const otherApp = makeApp(customerPrincipal(otherCustomerId));
    await otherApp.ready();
    const other = await otherApp.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}/pdf`,
    });
    expect(other.statusCode).toBe(404);
    await otherApp.close();
  });

  it("requires billing permission for staff and isolates tenants", async () => {
    const invoiceId = await insertInvoice(tenantId, customerId, "SCOPED");

    const viewerApp = makeApp(staffWithoutBilling);
    await viewerApp.ready();
    const forbidden = await viewerApp.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}/pdf`,
    });
    expect(forbidden.statusCode).toBe(403);
    await viewerApp.close();

    const otherTenantApp = makeApp({ ...staff, tenantId: otherTenantId });
    await otherTenantApp.ready();
    const crossTenant = await otherTenantApp.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}/pdf`,
    });
    expect(crossTenant.statusCode).toBe(404);
    await otherTenantApp.close();

    const unknown = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${randomUUID()}/pdf`,
    });
    expect(unknown.statusCode).toBe(404);
  });
});
