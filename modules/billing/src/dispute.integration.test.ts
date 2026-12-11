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
      `billing dispute tests skipped: ${error instanceof Error ? error.message : String(error)}`,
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
    clock: { now: () => new Date("2026-12-12T10:00:00.000Z") },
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

async function insertInvoice(tenant: string): Promise<string> {
  const statementId = randomUUID();
  const invoiceId = randomUUID();
  const day = String((invoiceSequence++ % 28) + 1).padStart(2, "0");
  const period = `2026-12-${day}`;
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
        period_end, currency, total_amount)
     values ($1, $2, $3, $4, $5, $6, $7, $7, 'CNY', 1000)`,
    [
      invoiceId,
      tenant,
      statementId,
      `ST-2026-${statementId.slice(0, 8)}`,
      `INV-${randomUUID()}`,
      customerId,
      period,
    ],
  );
  return invoiceId;
}

async function insertCharge(tenant: string): Promise<string> {
  const chargeId = randomUUID();
  await pool.query(
    `insert into billing.charge
       (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency)
     values ($1, $2, $3, $4, $5, 'Freight', 1000, 'CNY')`,
    [chargeId, tenant, customerId, randomUUID(), `WB-${randomUUID()}`],
  );
  return chargeId;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await pool.query("delete from billing.dispute where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
    await pool.query("delete from billing.charge where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
    await pool.query("delete from billing.statement where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
  }
  await pool.end();
});

interface DisputeResponse {
  id: string;
  invoiceId: string;
  chargeId: string | null;
  reason: string;
  status: string;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

describe.skipIf(!databaseReady)("billing disputes", () => {
  it("creates a dispute for an invoice and optional charge", async () => {
    const invoiceId = await insertInvoice(tenantId);
    const chargeId = await insertCharge(tenantId);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId, chargeId, reason: "Weight looks too high" },
    });
    expect(created.statusCode).toBe(201);
    const dispute = created.json() as DisputeResponse;
    expect(dispute).toMatchObject({
      invoiceId,
      chargeId,
      reason: "Weight looks too high",
      status: "OPEN",
      resolutionNote: null,
    });
    expect(auditActions).toContain("dispute.create");

    const withoutCharge = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId, reason: "Invoice total mismatch" },
    });
    expect(withoutCharge.statusCode).toBe(201);
    expect((withoutCharge.json() as DisputeResponse).chargeId).toBeNull();
  });

  it("rejects unknown or cross-tenant invoices and charges", async () => {
    const foreignInvoice = await insertInvoice(otherTenantId);
    const foreignCharge = await insertCharge(otherTenantId);

    const unknownInvoice = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId: randomUUID(), reason: "Missing invoice" },
    });
    expect(unknownInvoice.statusCode).toBe(404);

    const crossTenantInvoice = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId: foreignInvoice, reason: "Foreign invoice" },
    });
    expect(crossTenantInvoice.statusCode).toBe(404);

    const invoiceId = await insertInvoice(tenantId);
    const crossTenantCharge = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId, chargeId: foreignCharge, reason: "Foreign charge" },
    });
    expect(crossTenantCharge.statusCode).toBe(404);

    const unknownCharge = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId, chargeId: randomUUID(), reason: "Missing charge" },
    });
    expect(unknownCharge.statusCode).toBe(404);

    const emptyReason = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId, reason: "   " },
    });
    expect(emptyReason.statusCode).toBe(400);
  });

  it("allows only OPEN to UNDER_REVIEW to ACCEPTED or REJECTED", async () => {
    const invoiceId = await insertInvoice(tenantId);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId, reason: "Duplicate line" },
    });
    const dispute = created.json() as DisputeResponse;

    const directAccept = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/disputes/${dispute.id}`,
      payload: { status: "ACCEPTED" },
    });
    expect(directAccept.statusCode).toBe(409);

    const review = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/disputes/${dispute.id}`,
      payload: { status: "UNDER_REVIEW", resolutionNote: "Checking with carrier" },
    });
    expect(review.statusCode).toBe(200);
    expect(review.json()).toMatchObject({
      status: "UNDER_REVIEW",
      resolutionNote: "Checking with carrier",
    });

    const accepted = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/disputes/${dispute.id}`,
      payload: { status: "ACCEPTED", resolutionNote: "Charge removed" },
    });
    expect(accepted.statusCode).toBe(200);
    expect((accepted.json() as DisputeResponse).status).toBe("ACCEPTED");
    expect(auditActions).toContain("dispute.update");

    const reopen = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/disputes/${dispute.id}`,
      payload: { status: "UNDER_REVIEW" },
    });
    expect(reopen.statusCode).toBe(409);

    const rejectedAfterAccept = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/disputes/${dispute.id}`,
      payload: { status: "REJECTED" },
    });
    expect(rejectedAfterAccept.statusCode).toBe(409);

    const noFields = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/disputes/${dispute.id}`,
      payload: {},
    });
    expect(noFields.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/disputes/${randomUUID()}`,
      payload: { status: "UNDER_REVIEW" },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it("filters by status and invoice and isolates tenants", async () => {
    await pool.query("delete from billing.dispute where tenant_id = any($1)", [
      [tenantId, otherTenantId],
    ]);
    const invoiceA = await insertInvoice(tenantId);
    const invoiceB = await insertInvoice(tenantId);
    const foreignInvoice = await insertInvoice(otherTenantId);

    const first = await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId: invoiceA, reason: "A" },
    });
    await app.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId: invoiceB, reason: "B" },
    });
    await pool.query(
      `insert into billing.dispute (id, tenant_id, invoice_id, reason)
       values ($1, $2, $3, 'Foreign')`,
      [randomUUID(), otherTenantId, foreignInvoice],
    );

    const byInvoice = await app.inject({
      method: "GET",
      url: `/api/v1/billing/disputes?invoiceId=${invoiceA}`,
    });
    expect(byInvoice.statusCode).toBe(200);
    const byInvoiceBody = byInvoice.json() as { items: DisputeResponse[] };
    expect(byInvoiceBody.items).toHaveLength(1);
    expect(byInvoiceBody.items[0]!.id).toBe((first.json() as DisputeResponse).id);

    const all = await app.inject({ method: "GET", url: "/api/v1/billing/disputes" });
    expect(all.statusCode).toBe(200);
    expect((all.json() as { items: DisputeResponse[] }).items).toHaveLength(2);

    const filtered = await app.inject({
      method: "GET",
      url: "/api/v1/billing/disputes?status=UNDER_REVIEW",
    });
    expect((filtered.json() as { items: DisputeResponse[] }).items).toEqual([]);

    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/billing/disputes?status=UNKNOWN",
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("requires billing permissions", async () => {
    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const invoiceId = await insertInvoice(tenantId);

    const create = await viewerApp.inject({
      method: "POST",
      url: "/api/v1/billing/disputes",
      payload: { invoiceId, reason: "Viewer" },
    });
    expect(create.statusCode).toBe(403);

    const list = await viewerApp.inject({ method: "GET", url: "/api/v1/billing/disputes" });
    expect(list.statusCode).toBe(200);
    await viewerApp.close();
  });
});
