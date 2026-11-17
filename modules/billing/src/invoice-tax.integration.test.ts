import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StatementService } from "./statement-service.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const connectionString =
  process.env["DATABASE_URL"] ??
  "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics";

const pool = new pg.Pool({ connectionString, max: 4 });
const tenants: string[] = [];
const service = new StatementService(
  pool,
  { next: async () => 1 },
  { now: () => new Date("2026-12-15T10:00:00.000Z") },
);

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
      `billing invoice tax tests skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    client?.release();
  }
}

const databaseReady = await prepareDatabase();

function newTenant(): string {
  const tenantId = randomUUID();
  tenants.push(tenantId);
  return tenantId;
}

async function insertLockedStatement(input: {
  tenantId: string;
  periodEnd: string;
  total: number;
}): Promise<string> {
  const id = randomUUID();
  const statementNo = `ST-2026-${id.slice(0, 8)}`;
  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end, status,
        currency, total_amount, charge_count, locked_at)
     values ($1, $2, $3, $4, $5, $5, 'LOCKED', 'CNY', $6, 1, now())`,
    [id, input.tenantId, statementNo, randomUUID(), input.periodEnd, input.total],
  );
  return id;
}

async function insertTaxRate(input: {
  tenantId: string;
  name: string;
  rateBp: number;
  inclusive: boolean;
  effectiveFrom: string;
  effectiveTo?: string | null;
  country?: string | null;
  region?: string | null;
  active?: boolean;
}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into billing.tax_rate
       (id, tenant_id, name, country, region, rate_bp, inclusive,
        effective_from, effective_to, active)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      input.tenantId,
      input.name,
      input.country ?? null,
      input.region ?? null,
      input.rateBp,
      input.inclusive,
      input.effectiveFrom,
      input.effectiveTo ?? null,
      input.active ?? true,
    ],
  );
  return id;
}

beforeAll(async () => {
  if (!databaseReady) return;
});

afterAll(async () => {
  if (databaseReady) {
    await pool.query("delete from billing.statement where tenant_id = any($1)", [tenants]);
    await pool.query("delete from billing.tax_rate where tenant_id = any($1)", [tenants]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("invoice tax persistence", () => {
  it("stores inclusive tax and keeps the gross total", async () => {
    const tenantId = newTenant();
    const statementId = await insertLockedStatement({
      tenantId,
      periodEnd: "2026-11-30",
      total: 10000,
    });
    const taxRateId = await insertTaxRate({
      tenantId,
      name: "VAT 13% inclusive",
      rateBp: 1300,
      inclusive: true,
      effectiveFrom: "2026-01-01",
    });

    const invoice = await service.createInvoice(tenantId, statementId);
    expect(invoice.totalAmount).toEqual({ amount: 10000, currency: "CNY" });
    expect(invoice.taxAmount).toEqual({ amount: 1150, currency: "CNY" });
    expect(invoice.taxRateId).toBe(taxRateId);
    expect(invoice.taxRateName).toBe("VAT 13% inclusive");
  });

  it("adds exclusive tax to the net total", async () => {
    const tenantId = newTenant();
    const statementId = await insertLockedStatement({
      tenantId,
      periodEnd: "2026-11-30",
      total: 10000,
    });
    await insertTaxRate({
      tenantId,
      name: "VAT 10% exclusive",
      rateBp: 1000,
      inclusive: false,
      effectiveFrom: "2026-01-01",
    });

    const invoice = await service.createInvoice(tenantId, statementId);
    expect(invoice.totalAmount).toEqual({ amount: 11000, currency: "CNY" });
    expect(invoice.taxAmount).toEqual({ amount: 1000, currency: "CNY" });
    expect(invoice.taxRateName).toBe("VAT 10% exclusive");
  });

  it("rounds exclusive tax half up", async () => {
    const tenantId = newTenant();
    const statementId = await insertLockedStatement({
      tenantId,
      periodEnd: "2026-11-30",
      total: 55,
    });
    await insertTaxRate({
      tenantId,
      name: "VAT 10%",
      rateBp: 1000,
      inclusive: false,
      effectiveFrom: "2026-01-01",
    });

    const invoice = await service.createInvoice(tenantId, statementId);
    expect(invoice.taxAmount).toEqual({ amount: 6, currency: "CNY" });
    expect(invoice.totalAmount).toEqual({ amount: 61, currency: "CNY" });
  });

  it("ignores non-global, inactive and not-yet-effective rates", async () => {
    const tenantId = newTenant();
    const statementId = await insertLockedStatement({
      tenantId,
      periodEnd: "2026-11-30",
      total: 10000,
    });
    await insertTaxRate({
      tenantId,
      name: "China only",
      rateBp: 2000,
      inclusive: false,
      effectiveFrom: "2026-01-01",
      country: "CN",
    });
    await insertTaxRate({
      tenantId,
      name: "Future global",
      rateBp: 3000,
      inclusive: false,
      effectiveFrom: "2026-12-01",
    });
    await insertTaxRate({
      tenantId,
      name: "Archived global",
      rateBp: 4000,
      inclusive: false,
      effectiveFrom: "2026-01-01",
      active: false,
    });

    const invoice = await service.createInvoice(tenantId, statementId);
    expect(invoice.totalAmount).toEqual({ amount: 10000, currency: "CNY" });
    expect(invoice.taxAmount).toEqual({ amount: 0, currency: "CNY" });
    expect(invoice.taxRateId).toBeNull();
    expect(invoice.taxRateName).toBeNull();
  });

  it("returns the stored tax snapshot on repeated reads and re-issuing", async () => {
    const tenantId = newTenant();
    const statementId = await insertLockedStatement({
      tenantId,
      periodEnd: "2026-11-30",
      total: 10000,
    });
    await insertTaxRate({
      tenantId,
      name: "VAT 13%",
      rateBp: 1300,
      inclusive: false,
      effectiveFrom: "2026-01-01",
    });

    const first = await service.createInvoice(tenantId, statementId);
    const again = await service.createInvoice(tenantId, statementId);
    expect(again.id).toBe(first.id);
    expect(again.taxAmount).toEqual({ amount: 1300, currency: "CNY" });
    expect(again.totalAmount).toEqual({ amount: 11300, currency: "CNY" });

    await pool.query(
      `update billing.tax_rate set rate_bp = 500 where tenant_id = $1`,
      [tenantId],
    );
    const detail = await service.getInvoice(tenantId, first.id);
    expect(detail?.taxAmount).toEqual({ amount: 1300, currency: "CNY" });
    expect(detail?.taxRateName).toBe("VAT 13%");
    expect(detail?.totalAmount).toEqual({ amount: 11300, currency: "CNY" });

    const count = await pool.query<{ count: number }>(
      `select count(*)::int as count from billing.invoice where tenant_id = $1`,
      [tenantId],
    );
    expect(count.rows[0]!.count).toBe(1);
  });
});
