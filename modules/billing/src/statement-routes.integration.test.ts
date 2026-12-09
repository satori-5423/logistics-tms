import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import { registerBillingRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenants: string[] = [];

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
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
      `billing statement route tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();

afterAll(async () => {
  if (databaseReady && tenants.length > 0) {
    await pool.query("delete from billing.invoice where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.statement where tenant_id = any($1::uuid[])", [tenants]);
    await pool.query("delete from billing.charge where tenant_id = any($1::uuid[])", [tenants]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("billing statement and invoice routes", () => {
  let app: FastifyInstance;
  const tenantId = newTenant();
  const customerA = randomUUID();
  const customerB = randomUUID();
  let invoiceSequence = 0;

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
    username: "staff",
    roles: ["staff"],
    permissions: [],
  };

  function customerPrincipal(customerId?: string): Principal {
    return {
      userId: randomUUID(),
      tenantId,
      username: "customer",
      roles: ["customer"],
      permissions: [],
      ...(customerId ? { customerId } : {}),
    };
  }

  async function buildApp(principal: Principal): Promise<void> {
    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = principal;
    });
    app.setErrorHandler((rawError, _request, reply) => {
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
            invoiceSequence += 1;
            return invoiceSequence;
          },
        },
        audit: { record: async () => undefined },
        orders: {
          getOrderCustomer: async () => customerA,
        },
        transport: {
          getByWaybillNo: async () => ({
            customerId: customerA,
            originCity: "Shanghai",
            destinationCity: "Beijing",
            carrierId: randomUUID(),
            carrierName: "Carrier A",
          }),
        },
        mdm: {
          getCustomer: async (_tenant: string, id: string) =>
            id === customerA || id === customerB
              ? { id, code: "C", name: "Customer", contactName: null, contactPhone: null, email: null, city: null, createdAt: "2026-01-01T00:00:00.000Z" }
              : null,
          customerNames: async (_tenant: string, ids: string[]) =>
            new Map(ids.map((id) => [id, id === customerA ? "Northwind Foods" : "Aurora Retail"])),
        },
      },
    } as unknown as ModuleContext;

    registerBillingRoutes(app, ctx);
    await app.ready();
  }

  async function insertCharge(
    customerId: string | null,
    amount: number,
    waybillNo: string | null = "WB-2026-000001",
  ): Promise<void> {
    await pool.query(
      `insert into billing.charge
         (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, 'CNY', $8)`,
      [
        randomUUID(),
        tenantId,
        customerId,
        randomUUID(),
        waybillNo,
        "Freight charge",
        amount,
        "2026-12-05T12:00:00.000Z",
      ],
    );
  }

  async function createStatement(customerId: string): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/statements",
      payload: { customerId, periodStart: "2026-12-01", periodEnd: "2026-12-31" },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  }

  async function lockStatement(id: string): Promise<void> {
    const response = await app.inject({ method: "POST", url: `/api/v1/statements/${id}/lock` });
    expect(response.statusCode).toBe(200);
  }

  async function issueInvoice(statementId: string): Promise<{ id: string; invoiceNo: string }> {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/invoices",
      payload: { statementId },
    });
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; invoiceNo: string };
  }

  afterEach(async () => {
    await app.close();
    await pool.query(`delete from billing.margin_daily where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from billing.invoice where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from billing.statement where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from billing.charge where tenant_id = $1`, [tenantId]);
  });

  it("generates, locks, invoices and exports a statement", async () => {
    await buildApp(staff);
    await insertCharge(customerA, 1000);
    await insertCharge(customerA, 2500);

    const statementId = await createStatement(customerA);

    const list = await app.inject({ method: "GET", url: "/api/v1/statements" });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: Array<{ id: string; status: string; totalAmount: { amount: number } }> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe("DRAFT");
    expect(items[0]?.totalAmount.amount).toBe(3500);

    const detail = await app.inject({ method: "GET", url: `/api/v1/statements/${statementId}` });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { lines: unknown[] }).lines).toHaveLength(2);

    await lockStatement(statementId);
    const invoice = await issueInvoice(statementId);
    expect(invoice.invoiceNo).toMatch(/^INV-2026-\d{6}$/);

    const invoices = await app.inject({ method: "GET", url: "/api/v1/invoices" });
    expect(invoices.statusCode).toBe(200);
    expect((invoices.json() as { items: unknown[] }).items).toHaveLength(1);

    const invoiceDetail = await app.inject({ method: "GET", url: `/api/v1/invoices/${invoice.id}` });
    expect(invoiceDetail.statusCode).toBe(200);
    expect((invoiceDetail.json() as { lines: unknown[] }).lines).toHaveLength(2);

    const { rows: numbers } = await pool.query<{ statement_no: string }>(
      `select statement_no from billing.statement where tenant_id = $1 and id = $2`,
      [tenantId, statementId],
    );
    const statementNo = numbers[0]?.statement_no;
    expect(statementNo).toMatch(/^ST-2026-\d{6}$/);

    const csv = await app.inject({ method: "GET", url: `/api/v1/statements/${statementId}/export` });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain(`${statementNo}.csv`);
    expect(csv.body).toContain("Statement No.,Customer");
    expect(csv.body).toContain(statementNo!);
    expect(csv.body).toContain("Northwind Foods");
    expect(csv.body).toContain("35.00,CNY");

    const localized = await app.inject({
      method: "GET",
      url: `/api/v1/statements/${statementId}/export`,
      headers: { "accept-language": "zh-CN,zh;q=0.9" },
    });
    expect(localized.body).toContain("对账单编号,客户");
    expect(localized.body).toContain("已锁定");

    const invoiceCsvResponse = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoice.id}/export`,
    });
    expect(invoiceCsvResponse.statusCode).toBe(200);
    expect(invoiceCsvResponse.headers["content-disposition"]).toContain(`${invoice.invoiceNo}.csv`);
    expect(invoiceCsvResponse.body).toContain(invoice.invoiceNo);
    expect(invoiceCsvResponse.body).toContain(statementNo!);
    expect(invoiceCsvResponse.body).toContain("Northwind Foods");
  });

  it("scopes statements and invoices to the bound customer", async () => {
    await buildApp(staff);
    await insertCharge(customerA, 1000);
    await insertCharge(customerB, 2000);
    const statementA = await createStatement(customerA);
    const statementB = await createStatement(customerB);
    await lockStatement(statementA);
    await lockStatement(statementB);
    const invoiceA = await issueInvoice(statementA);
    const invoiceB = await issueInvoice(statementB);

    await app.close();
    await buildApp(customerPrincipal(customerA));

    const statements = await app.inject({ method: "GET", url: "/api/v1/statements" });
    expect(statements.statusCode).toBe(200);
    const statementItems = (statements.json() as { items: Array<{ id: string }> }).items;
    expect(statementItems.map((item) => item.id)).toEqual([statementA]);

    const otherStatement = await app.inject({ method: "GET", url: `/api/v1/statements/${statementB}` });
    expect(otherStatement.statusCode).toBe(404);

    const invoices = await app.inject({ method: "GET", url: "/api/v1/invoices" });
    expect(invoices.statusCode).toBe(200);
    expect((invoices.json() as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual([
      invoiceA.id,
    ]);

    const otherInvoice = await app.inject({ method: "GET", url: `/api/v1/invoices/${invoiceB.id}` });
    expect(otherInvoice.statusCode).toBe(404);

    const ownCsv = await app.inject({ method: "GET", url: `/api/v1/statements/${statementA}/export` });
    expect(ownCsv.statusCode).toBe(200);
    const otherCsv = await app.inject({ method: "GET", url: `/api/v1/statements/${statementB}/export` });
    expect(otherCsv.statusCode).toBe(404);
  });

  it("rejects unbound customers and callers without billing permissions", async () => {
    await buildApp(customerPrincipal());
    expect((await app.inject({ method: "GET", url: "/api/v1/statements" })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/v1/invoices" })).statusCode).toBe(403);

    await app.close();
    await buildApp(staffWithoutBilling);
    expect((await app.inject({ method: "GET", url: "/api/v1/statements" })).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/statements",
          payload: { customerId: customerA, periodStart: "2026-12-01", periodEnd: "2026-12-31" },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("validates input, customer existence and the lock requirement for invoices", async () => {
    await buildApp(staff);
    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/statements",
      payload: { customerId: "not-a-uuid", periodStart: "2026-12-01", periodEnd: "2026-12-31" },
    });
    expect(invalid.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/statements",
      payload: { customerId: randomUUID(), periodStart: "2026-12-01", periodEnd: "2026-12-31" },
    });
    expect(unknown.statusCode).toBe(404);

    await insertCharge(customerA, 500);
    const statementId = await createStatement(customerA);
    const earlyInvoice = await app.inject({
      method: "POST",
      url: "/api/v1/invoices",
      payload: { statementId },
    });
    expect(earlyInvoice.statusCode).toBe(422);

    const missingLock = await app.inject({
      method: "POST",
      url: `/api/v1/statements/${randomUUID()}/lock`,
    });
    expect(missingLock.statusCode).toBe(404);
  });

  it("backfills a charge without a customer before generating", async () => {
    await buildApp(staff);
    await insertCharge(null, 5000);

    const statementId = await createStatement(customerA);
    const detail = await app.inject({ method: "GET", url: `/api/v1/statements/${statementId}` });
    expect(detail.statusCode).toBe(200);
    const body = detail.json() as {
      chargeCount: number;
      totalAmount: { amount: number };
      customerId: string;
    };
    expect(body.customerId).toBe(customerA);
    expect(body.chargeCount).toBe(1);
    expect(body.totalAmount.amount).toBe(5000);
  });

  it("falls back to the order customer when the charge has no waybill", async () => {
    await buildApp(staff);
    await insertCharge(null, 5000, null);

    const statementId = await createStatement(customerA);
    const detail = await app.inject({ method: "GET", url: `/api/v1/statements/${statementId}` });
    expect(detail.statusCode).toBe(200);
    const body = detail.json() as { chargeCount: number; totalAmount: { amount: number } };
    expect(body.chargeCount).toBe(1);
    expect(body.totalAmount.amount).toBe(5000);
  });
});
