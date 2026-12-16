import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { BillingService } from "./billing-service.ts";
import {
  createTestPool,
  deleteBillingTenantRows,
  prepareBillingDatabase,
} from "./test-database.ts";

const pool = createTestPool();
const databaseReady = await prepareBillingDatabase(pool);
const tenantA = randomUUID();
const tenantB = randomUUID();
const billing = new BillingService(pool, { publish: async () => undefined });

async function insertStatementRow(
  tenantId: string,
  customerId: string,
  statementNo = `ST-${randomUUID()}`,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into billing.statement
       (id, tenant_id, statement_no, customer_id, period_start, period_end, currency)
     values ($1, $2, $3, $4, '2026-01-01', '2026-01-31', 'CNY')`,
    [id, tenantId, statementNo, customerId],
  );
  return id;
}

async function insertInvoiceRow(tenantId: string, customerId: string): Promise<string> {
  const parentCustomer = randomUUID();
  const statementId = await insertStatementRow(tenantId, parentCustomer);
  const statement = await pool.query<{ statement_no: string }>(
    `select statement_no from billing.statement where id = $1`,
    [statementId],
  );
  const id = randomUUID();
  await pool.query(
    `insert into billing.invoice
       (id, tenant_id, statement_id, statement_no, invoice_no, customer_id,
        period_start, period_end, currency, total_amount)
     values ($1, $2, $3, $4, $5, $6, '2026-01-01', '2026-01-31', 'CNY', 1000)`,
    [id, tenantId, statementId, statement.rows[0]!.statement_no, `INV-${randomUUID()}`, customerId],
  );
  return id;
}

const tableCases: Array<[string, (tenantId: string, customerId: string) => Promise<void>]> = [
  [
    "charge",
    async (tenantId, customerId) => {
      await pool.query(
        `insert into billing.charge
           (id, tenant_id, customer_id, order_id, description, amount, currency)
         values ($1, $2, $3, $4, 'Freight', 1000, 'CNY')`,
        [randomUUID(), tenantId, customerId, randomUUID()],
      );
    },
  ],
  [
    "rate_card",
    async (tenantId, customerId) => {
      await pool.query(
        `insert into billing.rate_card (id, tenant_id, name, customer_id)
         values ($1, $2, $3, $4)`,
        [randomUUID(), tenantId, `Card ${randomUUID()}`, customerId],
      );
    },
  ],
  [
    "statement",
    async (tenantId, customerId) => {
      await insertStatementRow(tenantId, customerId);
    },
  ],
  [
    "invoice",
    async (tenantId, customerId) => {
      await insertInvoiceRow(tenantId, customerId);
    },
  ],
  [
    "carrier_cost",
    async (tenantId, customerId) => {
      await pool.query(
        `insert into billing.carrier_cost
           (id, tenant_id, order_id, customer_id, amount, currency, incurred_on)
         values ($1, $2, $3, $4, 500, 'CNY', '2026-01-15')`,
        [randomUUID(), tenantId, randomUUID(), customerId],
      );
    },
  ],
  [
    "margin_daily",
    async (tenantId, customerId) => {
      await pool.query(
        `insert into billing.margin_daily
           (tenant_id, customer_id, origin_city, destination_city, period_date, currency,
            revenue_amount, cost_amount, charge_count)
         values ($1, $2, '', '', '2026-01-15', 'CNY', 1000, 500, 1)`,
        [tenantId, customerId],
      );
    },
  ],
  [
    "credit_note",
    async (tenantId, customerId) => {
      const invoiceId = await insertInvoiceRow(tenantId, randomUUID());
      await pool.query(
        `insert into billing.credit_note
           (id, tenant_id, invoice_id, customer_id, currency, amount, reason, credit_no)
         values ($1, $2, $3, $4, 'CNY', 100, 'Credit', $5)`,
        [randomUUID(), tenantId, invoiceId, customerId, `CN-${randomUUID()}`],
      );
    },
  ],
  [
    "surcharge_rule",
    async (tenantId, customerId) => {
      await pool.query(
        `insert into billing.surcharge_rule
           (id, tenant_id, customer_id, amount, currency, note)
         values ($1, $2, $3, 100, 'CNY', 'Fuel')`,
        [randomUUID(), tenantId, customerId],
      );
    },
  ],
  [
    "statement_schedule",
    async (tenantId, customerId) => {
      await pool.query(
        `insert into billing.statement_schedule
           (id, tenant_id, customer_id, cadence, next_run_on)
         values ($1, $2, $3, 'MONTHLY', '2026-02-01')`,
        [randomUUID(), tenantId, customerId],
      );
    },
  ],
];

afterEach(async () => {
  if (!databaseReady) return;
  for (const table of [
    "credit_note",
    "invoice",
    "statement",
    "carrier_cost",
    "margin_daily",
    "charge",
    "rate_card",
    "surcharge_rule",
    "statement_schedule",
  ] as const) {
    await deleteBillingTenantRows(pool, table, [tenantA, tenantB]);
  }
});

afterAll(async () => {
  await pool.end();
});

describe.skipIf(!databaseReady)("BillingService.hasCustomerReferences", () => {
  for (const [table, insert] of tableCases) {
    it(`detects references in billing.${table} and isolates tenants`, async () => {
      const customerId = randomUUID();
      await insert(tenantA, customerId);

      expect(await billing.hasCustomerReferences(tenantA, customerId)).toBe(true);
      expect(await billing.hasCustomerReferences(tenantA, randomUUID())).toBe(false);
      expect(await billing.hasCustomerReferences(tenantB, customerId)).toBe(false);
    });
  }

  it("returns false for a customer with no billing references", async () => {
    expect(await billing.hasCustomerReferences(tenantA, randomUUID())).toBe(false);
  });

  it("finds references only in the requested tenant", async () => {
    const customerId = randomUUID();
    await pool.query(
      `insert into billing.charge
         (id, tenant_id, customer_id, order_id, description, amount, currency)
       values ($1, $2, $3, $4, 'Freight', 1000, 'CNY')`,
      [randomUUID(), tenantB, customerId, randomUUID()],
    );
    expect(await billing.hasCustomerReferences(tenantA, customerId)).toBe(false);
    expect(await billing.hasCustomerReferences(tenantB, customerId)).toBe(true);
  });
});
