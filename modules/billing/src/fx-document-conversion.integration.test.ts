import { randomUUID } from "node:crypto";
import type { Principal } from "@logistics/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createBillingTestApp,
  createTestPool,
  deleteBillingTenantRows,
  prepareBillingDatabase,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareBillingDatabase(pool);
const tenantA = randomUUID();
const tenantB = randomUUID();
const customerA = randomUUID();
let sequence = 0;

const staff: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const viewer: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "viewer",
  roles: ["staff"],
  permissions: ["billing:read"],
};

const outsider: Principal = {
  userId: randomUUID(),
  tenantId: tenantA,
  username: "staff",
  roles: ["staff"],
  permissions: [],
};

function makeApp(principal: Principal, tenantId = tenantA) {
  return createBillingTestApp(pool, principal, {
    tenantId,
    clock: () => new Date("2026-12-15T10:00:00.000Z"),
  });
}

async function insertFx(input: {
  tenantId?: string;
  base: string;
  quote: string;
  rate: number;
  effectiveDate: string;
}): Promise<void> {
  await pool.query(
    `insert into billing.fx_rate
       (id, tenant_id, base_currency, quote_currency, rate, effective_date)
     values ($1, $2, $3, $4, $5::numeric, $6::date)`,
    [
      randomUUID(),
      input.tenantId ?? tenantA,
      input.base,
      input.quote,
      input.rate,
      input.effectiveDate,
    ],
  );
}

async function insertStatement(input: {
  tenantId?: string;
  customerId?: string;
  currency: string;
  total: number;
  periodStart: string;
  periodEnd: string;
}): Promise<{ statementId: string; statementNo: string }> {
  const index = sequence++;
  const statementId = randomUUID();
  const statementNo = `ST-2026-${String(index + 1).padStart(6, "0")}`;
  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end,
        status, currency, total_amount, charge_count, locked_at)
     values ($1, $2, $3, $4, $5::date, $6::date, 'LOCKED', $7, $8, 1, now())`,
    [
      statementId,
      input.tenantId ?? tenantA,
      statementNo,
      input.customerId ?? customerA,
      input.periodStart,
      input.periodEnd,
      input.currency,
      input.total,
    ],
  );
  return { statementId, statementNo };
}

async function insertInvoice(input: {
  tenantId?: string;
  customerId?: string;
  currency: string;
  total: number;
  issuedAt: string;
}): Promise<string> {
  const { statementId, statementNo } = await insertStatement({
    tenantId: input.tenantId,
    customerId: input.customerId,
    currency: input.currency,
    total: input.total,
    periodStart: "2026-12-01",
    periodEnd: "2026-12-10",
  });
  const invoiceId = randomUUID();
  await pool.query(
    `insert into billing.invoice
       (id, tenant_id, statement_id, statement_no, invoice_no, customer_id, period_start,
        period_end, status, currency, total_amount, issued_at)
     values ($1, $2, $3, $4, $5, $6, '2026-12-01', '2026-12-10', 'ISSUED', $7, $8, $9)`,
    [
      invoiceId,
      input.tenantId ?? tenantA,
      statementId,
      statementNo,
      `INV-2026-${String(sequence + 1000).padStart(6, "0")}`,
      input.customerId ?? customerA,
      input.currency,
      input.total,
      input.issuedAt,
    ],
  );
  return invoiceId;
}

async function insertMarginDaily(input: {
  tenantId?: string;
  customerId?: string;
  periodDate: string;
  currency: string;
  revenue: number;
  cost: number;
  chargeCount?: number;
  originCity?: string;
  destinationCity?: string;
}): Promise<void> {
  await pool.query(
    `insert into billing.margin_daily
       (tenant_id, customer_id, origin_city, destination_city, period_date, currency,
        revenue_amount, cost_amount, charge_count)
     values ($1, $2, $3, $4, $5::date, $6, $7, $8, $9)`,
    [
      input.tenantId ?? tenantA,
      input.customerId ?? customerA,
      input.originCity ?? "Shanghai",
      input.destinationCity ?? "Beijing",
      input.periodDate,
      input.currency,
      input.revenue,
      input.cost,
      input.chargeCount ?? 1,
    ],
  );
}

let app: ReturnType<typeof makeApp>;

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterEach(async () => {
  if (!databaseReady) return;
  await deleteBillingTenantRows(pool, "fx_rate", [tenantA, tenantB]);
  await deleteBillingTenantRows(pool, "margin_daily", [tenantA, tenantB]);
  await deleteBillingTenantRows(pool, "statement", [tenantA, tenantB]);
});

afterAll(async () => {
  await app?.close();
  await pool.end();
});

describe.skipIf(!databaseReady)("FX conversion on documents and reports", () => {
  it("adds statement baseConversion with the latest rate on periodEnd", async () => {
    const { statementId } = await insertStatement({
      currency: "USD",
      total: 10000,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-10",
    });
    await insertFx({ base: "USD", quote: "CNY", rate: 7, effectiveDate: "2026-12-01" });
    await insertFx({ base: "USD", quote: "CNY", rate: 8, effectiveDate: "2026-12-05" });
    await insertFx({ base: "USD", quote: "CNY", rate: 9, effectiveDate: "2026-12-20" });
    await insertFx({ tenantId: tenantB, base: "USD", quote: "CNY", rate: 99, effectiveDate: "2026-12-05" });

    const original = await app.inject({ method: "GET", url: `/api/v1/statements/${statementId}` });
    expect(original.statusCode).toBe(200);
    expect(original.json()).toMatchObject({ totalAmount: { amount: 10000, currency: "USD" } });
    expect(original.json()).not.toHaveProperty("baseConversion");

    const converted = await app.inject({
      method: "GET",
      url: `/api/v1/statements/${statementId}?baseCurrency=cny`,
    });
    expect(converted.statusCode).toBe(200);
    expect(converted.json()).toMatchObject({
      totalAmount: { amount: 10000, currency: "USD" },
      baseConversion: {
        baseCurrency: "CNY",
        amount: 80000,
        rate: 8,
        effectiveDate: "2026-12-05",
        asOf: "2026-12-10",
      },
    });

    const identity = await app.inject({
      method: "GET",
      url: `/api/v1/statements/${statementId}?baseCurrency=USD`,
    });
    expect(identity.json()).toMatchObject({
      baseConversion: {
        baseCurrency: "USD",
        amount: 10000,
        rate: 1,
        effectiveDate: "2026-12-10",
        asOf: "2026-12-10",
      },
    });

    const missing = await app.inject({
      method: "GET",
      url: `/api/v1/statements/${statementId}?baseCurrency=JPY`,
    });
    expect(missing.statusCode).toBe(422);
    expect((missing.json() as { error: { message: string } }).error.message).toContain("USD->JPY");

    const invalid = await app.inject({
      method: "GET",
      url: `/api/v1/statements/${statementId}?baseCurrency=US`,
    });
    expect(invalid.statusCode).toBe(400);

    const otherStaff: Principal = { ...staff, userId: randomUUID(), tenantId: tenantB };
    const otherApp = makeApp(otherStaff, tenantB);
    await otherApp.ready();
    expect(
      (
        await otherApp.inject({
          method: "GET",
          url: `/api/v1/statements/${statementId}?baseCurrency=CNY`,
        })
      ).statusCode,
    ).toBe(404);
    await otherApp.close();
  });

  it("adds invoice baseConversion using the UTC issued date", async () => {
    const invoiceId = await insertInvoice({
      currency: "USD",
      total: 12500,
      issuedAt: "2026-12-10T23:30:00.000Z",
    });
    await insertFx({ base: "USD", quote: "CNY", rate: 7, effectiveDate: "2026-12-01" });
    await insertFx({ base: "USD", quote: "CNY", rate: 8, effectiveDate: "2026-12-05" });

    const original = await app.inject({ method: "GET", url: `/api/v1/invoices/${invoiceId}` });
    expect(original.statusCode).toBe(200);
    expect(original.json()).not.toHaveProperty("baseConversion");

    const converted = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}?baseCurrency=CNY`,
    });
    expect(converted.statusCode).toBe(200);
    expect(converted.json()).toMatchObject({
      totalAmount: { amount: 12500, currency: "USD" },
      baseConversion: {
        baseCurrency: "CNY",
        amount: 100000,
        rate: 8,
        effectiveDate: "2026-12-05",
        asOf: "2026-12-10",
      },
    });

    const identity = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}?baseCurrency=USD`,
    });
    expect(identity.json()).toMatchObject({
      baseConversion: {
        baseCurrency: "USD",
        amount: 12500,
        rate: 1,
        effectiveDate: "2026-12-10",
        asOf: "2026-12-10",
      },
    });

    const missing = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}?baseCurrency=JPY`,
    });
    expect(missing.statusCode).toBe(422);
    expect((missing.json() as { error: { message: string } }).error.message).toContain("USD->JPY");

    const invalid = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${invoiceId}?baseCurrency=US`,
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("converts margin rows date-by-date before aggregating", async () => {
    await insertMarginDaily({
      periodDate: "2026-12-01",
      currency: "USD",
      revenue: 1000,
      cost: 400,
    });
    await insertMarginDaily({
      periodDate: "2026-12-10",
      currency: "USD",
      revenue: 2000,
      cost: 600,
    });
    await insertMarginDaily({
      periodDate: "2026-12-05",
      currency: "EUR",
      revenue: 500,
      cost: 100,
    });
    await insertFx({ base: "USD", quote: "CNY", rate: 7, effectiveDate: "2026-12-01" });
    await insertFx({ base: "USD", quote: "CNY", rate: 8, effectiveDate: "2026-12-05" });
    await insertFx({ base: "USD", quote: "CNY", rate: 9, effectiveDate: "2026-12-20" });
    await insertFx({ tenantId: tenantB, base: "USD", quote: "CNY", rate: 99, effectiveDate: "2026-12-05" });

    const url =
      "/api/v1/margins?periodStart=2026-12-01&periodEnd=2026-12-31&currency=USD";
    const original = await app.inject({ method: "GET", url });
    expect(original.statusCode).toBe(200);
    const originalBody = original.json() as {
      rows: Array<Record<string, unknown>>;
      totals: Record<string, unknown>;
    };
    expect(originalBody).not.toHaveProperty("baseCurrency");
    expect(originalBody).not.toHaveProperty("baseTotals");
    expect(originalBody.rows[0]).not.toHaveProperty("baseRevenue");
    expect(originalBody.totals).toEqual({
      revenue: { amount: 3000, currency: "USD" },
      cost: { amount: 1000, currency: "USD" },
      margin: { amount: 2000, currency: "USD" },
      marginRate: 0.6667,
    });

    const converted = await app.inject({ method: "GET", url: `${url}&baseCurrency=cny` });
    expect(converted.statusCode).toBe(200);
    const body = converted.json() as {
      baseCurrency: string;
      rows: Array<Record<string, unknown>>;
      baseTotals: Record<string, unknown>;
    };
    expect(body.baseCurrency).toBe("CNY");
    expect(body.rows[0]).toMatchObject({
      currency: "USD",
      revenue: { amount: 3000, currency: "USD" },
      cost: { amount: 1000, currency: "USD" },
      margin: { amount: 2000, currency: "USD" },
      baseRevenue: { amount: 23000, currency: "CNY" },
      baseCost: { amount: 7600, currency: "CNY" },
      baseMargin: { amount: 15400, currency: "CNY" },
    });
    expect(body.baseTotals).toEqual({
      revenue: { amount: 23000, currency: "CNY" },
      cost: { amount: 7600, currency: "CNY" },
      margin: { amount: 15400, currency: "CNY" },
      marginRate: 0.6696,
    });

    const missing = await app.inject({ method: "GET", url: `${url}&baseCurrency=JPY` });
    expect(missing.statusCode).toBe(422);
    const message = (missing.json() as { error: { message: string } }).error.message;
    expect(message).toContain("USD->JPY");
    expect(message).toContain("2026-12-01");
  });

  it("requires billing:read for conversion details and keeps tenant scoping", async () => {
    const { statementId } = await insertStatement({
      currency: "USD",
      total: 1000,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-10",
    });
    await insertFx({ base: "USD", quote: "CNY", rate: 7, effectiveDate: "2026-12-01" });

    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    expect(
      (
        await viewerApp.inject({
          method: "GET",
          url: `/api/v1/statements/${statementId}?baseCurrency=CNY`,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await viewerApp.inject({
          method: "GET",
          url: "/api/v1/margins?periodStart=2026-12-01&periodEnd=2026-12-31&baseCurrency=CNY",
        })
      ).statusCode,
    ).toBe(200);
    await viewerApp.close();

    const outsiderApp = makeApp(outsider);
    await outsiderApp.ready();
    expect(
      (
        await outsiderApp.inject({
          method: "GET",
          url: `/api/v1/statements/${statementId}?baseCurrency=CNY`,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await outsiderApp.inject({
          method: "GET",
          url: "/api/v1/margins?periodStart=2026-12-01&periodEnd=2026-12-31&baseCurrency=CNY",
        })
      ).statusCode,
    ).toBe(403);
    await outsiderApp.close();
  });
});
