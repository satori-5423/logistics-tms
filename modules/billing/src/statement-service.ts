import { randomUUID } from "node:crypto";
import type {
  Clock,
  CreateStatementInput,
  Db,
  EventBus,
  Invoice,
  InvoiceDetail,
  ReferencePort,
  Statement,
  StatementDetail,
  StatementLine,
  StatementStatus,
} from "@logistics/contracts";
import {
  AppError,
  formatReference,
  InvoiceStatusSchema,
  StatementStatusSchema,
} from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { addRevenue } from "./margin-ledger.ts";
import { invoiceCsv, statementCsv } from "./statement-csv.ts";
import { computeTax } from "./tax.ts";

export interface ResolvedChargeCustomer {
  customerId: string;
  originCity: string | null;
  destinationCity: string | null;
  carrierId: string | null;
  carrierName: string | null;
}

export interface MissingChargeRef {
  orderId: string;
  waybillNo: string | null;
}

export type MissingCustomerResolver = (
  tenantId: string,
  charge: MissingChargeRef,
) => Promise<ResolvedChargeCustomer | null>;

interface StatementRow {
  id: string;
  statement_no: string;
  customer_id: string;
  period_start: string;
  period_end: string;
  status: string;
  currency: string;
  total_amount: number;
  charge_count: number;
  created_at: Date | string;
  locked_at: Date | string | null;
}

interface StatementLineRow {
  id: string;
  statement_id: string;
  charge_id: string;
  order_id: string;
  waybill_no: string | null;
  description: string;
  amount: number;
  currency: string;
  charge_created_at: Date | string;
}

interface InvoiceRow {
  id: string;
  statement_id: string;
  statement_no: string;
  invoice_no: string;
  customer_id: string;
  period_start: string;
  period_end: string;
  status: string;
  currency: string;
  total_amount: number;
  tax_amount: number;
  tax_rate_id: string | null;
  tax_rate_name: string | null;
  issued_at: Date | string;
}

interface ChargeRow {
  id: string;
  order_id: string;
  waybill_no: string | null;
  description: string;
  amount: number;
  currency: string;
  created_at: Date | string;
}

interface UnassignedChargeRow {
  id: string;
  order_id: string;
  waybill_no: string | null;
  origin_city: string | null;
  destination_city: string | null;
  carrier_id: string | null;
  carrier_name: string | null;
  amount: number;
  created_at: Date | string;
}

export interface StatementFilter {
  customerId?: string;
  status?: StatementStatus;
}

const STATEMENT_COLUMNS = `
  id, statement_no, customer_id, period_start::text as period_start, period_end::text as period_end,
  status, currency, total_amount, charge_count, created_at, locked_at
`;

const STATEMENT_LINE_COLUMNS = `
  id, statement_id, charge_id, order_id, waybill_no, description, amount, currency, charge_created_at
`;

const INVOICE_COLUMNS = `
  id, statement_id, statement_no, invoice_no, customer_id,
  period_start::text as period_start, period_end::text as period_end,
  status, currency, total_amount, tax_amount::int as tax_amount,
  tax_rate_id, tax_rate_name, issued_at
`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function statementStatus(value: string): StatementStatus {
  const parsed = StatementStatusSchema.safeParse(value);
  if (!parsed.success) throw new Error(`unknown statement status: ${value}`);
  return parsed.data;
}

function mapStatement(row: StatementRow): Statement {
  return {
    id: row.id,
    statementNo: row.statement_no,
    customerId: row.customer_id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: statementStatus(row.status),
    totalAmount: { amount: row.total_amount, currency: row.currency },
    chargeCount: row.charge_count,
    createdAt: iso(row.created_at),
    lockedAt: row.locked_at === null ? null : iso(row.locked_at),
  };
}

function mapLine(row: StatementLineRow): StatementLine {
  return {
    id: row.id,
    statementId: row.statement_id,
    chargeId: row.charge_id,
    orderId: row.order_id,
    waybillNo: row.waybill_no,
    description: row.description,
    amount: { amount: row.amount, currency: row.currency },
    chargeCreatedAt: iso(row.charge_created_at),
  };
}

function mapInvoice(row: InvoiceRow): Invoice {
  const parsed = InvoiceStatusSchema.safeParse(row.status);
  if (!parsed.success) throw new Error(`unknown invoice status: ${row.status}`);
  return {
    id: row.id,
    statementId: row.statement_id,
    statementNo: row.statement_no,
    invoiceNo: row.invoice_no,
    customerId: row.customer_id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: parsed.data,
    totalAmount: { amount: row.total_amount, currency: row.currency },
    taxAmount: { amount: row.tax_amount, currency: row.currency },
    taxRateId: row.tax_rate_id,
    taxRateName: row.tax_rate_name,
    issuedAt: iso(row.issued_at),
  };
}

/**
 * Period statements and invoices for one customer. Statements snapshot the
 * matching charges, can be regenerated while DRAFT, and become immutable once
 * LOCKED. Invoices can only be issued from a locked statement.
 */
export class StatementService {
  constructor(
    private readonly db: Db,
    private readonly reference: ReferencePort,
    private readonly clock: Clock,
    private readonly resolveCustomer?: MissingCustomerResolver,
    private readonly events?: EventBus,
  ) {}

  async generate(tenantId: string, input: CreateStatementInput): Promise<StatementDetail> {
    if (input.periodStart > input.periodEnd) {
      throw new AppError("VALIDATION_FAILED", "periodStart must not be after periodEnd");
    }
    const currency = (input.currency ?? "CNY").toUpperCase();

    return withTransaction(this.db, async (db) => {
      await this.backfillMissingCustomers(db, tenantId, input.periodStart, input.periodEnd, currency);

      const existing = await db.query<StatementRow>(
        `select ${STATEMENT_COLUMNS}
           from billing.statement
          where tenant_id = $1 and customer_id = $2
            and period_start = $3 and period_end = $4 and currency = $5
          for update`,
        [tenantId, input.customerId, input.periodStart, input.periodEnd, currency],
      );
      let row = existing.rows[0];
      if (!row) {
        const statementNo = await this.nextStatementNo(db, tenantId);
        const inserted = await db.query<StatementRow>(
          `insert into billing.statement
             (id, tenant_id, statement_no, customer_id, period_start, period_end, currency)
           values ($1, $2, $3, $4, $5, $6, $7)
           on conflict (tenant_id, customer_id, period_start, period_end, currency) do nothing
           returning ${STATEMENT_COLUMNS}`,
          [
            randomUUID(),
            tenantId,
            statementNo,
            input.customerId,
            input.periodStart,
            input.periodEnd,
            currency,
          ],
        );
        row = inserted.rows[0];
        if (!row) {
          const retry = await db.query<StatementRow>(
            `select ${STATEMENT_COLUMNS}
               from billing.statement
              where tenant_id = $1 and customer_id = $2
                and period_start = $3 and period_end = $4 and currency = $5
              for update`,
            [tenantId, input.customerId, input.periodStart, input.periodEnd, currency],
          );
          row = retry.rows[0];
        }
      }
      if (!row) throw new AppError("CONFLICT", "statement could not be created");
      if (row.status === "LOCKED") {
        throw new AppError("CONFLICT", "statement is locked");
      }

      const charges = await db.query<ChargeRow>(
        `select c.id, c.order_id, c.waybill_no, c.description, c.amount, c.currency, c.created_at
           from billing.charge c
          where c.tenant_id = $1
            and c.customer_id = $2
            and c.currency = $3
            and c.created_at >= $4::date
            and c.created_at < ($5::date + interval '1 day')
            and not exists (
              select 1
                from billing.statement_line l
                join billing.statement s
                  on s.tenant_id = l.tenant_id and s.id = l.statement_id
               where l.tenant_id = c.tenant_id
                 and l.charge_id = c.id
                 and s.status = 'LOCKED'
            )
          order by c.created_at, c.id`,
        [tenantId, input.customerId, currency, input.periodStart, input.periodEnd],
      );

      await db.query(`delete from billing.statement_line where tenant_id = $1 and statement_id = $2`, [
        tenantId,
        row.id,
      ]);

      let total = 0;
      for (const charge of charges.rows) {
        total += charge.amount;
        await db.query(
          `insert into billing.statement_line
             (id, tenant_id, statement_id, charge_id, order_id, waybill_no,
              description, amount, currency, charge_created_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            randomUUID(),
            tenantId,
            row.id,
            charge.id,
            charge.order_id,
            charge.waybill_no,
            charge.description,
            charge.amount,
            charge.currency,
            charge.created_at,
          ],
        );
      }

      const updated = await db.query<StatementRow>(
        `update billing.statement
            set total_amount = $3, charge_count = $4
          where tenant_id = $1 and id = $2
          returning ${STATEMENT_COLUMNS}`,
        [tenantId, row.id, total, charges.rows.length],
      );
      return this.detail(db, tenantId, updated.rows[0]!);
    });
  }

  async list(tenantId: string, filter: StatementFilter = {}): Promise<Statement[]> {
    const { rows } = await this.db.query<StatementRow>(
      `select ${STATEMENT_COLUMNS}
         from billing.statement
        where tenant_id = $1
          and ($2::uuid is null or customer_id = $2::uuid)
          and ($3::text is null or status = $3)
        order by period_start desc, created_at desc, id
        limit 200`,
      [tenantId, filter.customerId ?? null, filter.status ?? null],
    );
    return rows.map(mapStatement);
  }

  async get(tenantId: string, id: string): Promise<StatementDetail | null> {
    const { rows } = await this.db.query<StatementRow>(
      `select ${STATEMENT_COLUMNS} from billing.statement where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    if (!rows[0]) return null;
    return this.detail(this.db, tenantId, rows[0]);
  }

  async lock(tenantId: string, id: string): Promise<Statement | null> {
    return withTransaction(this.db, async (db) => {
      const { rows } = await db.query<StatementRow>(
        `select ${STATEMENT_COLUMNS} from billing.statement
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, id],
      );
      const row = rows[0];
      if (!row) return null;
      if (row.status === "LOCKED") return mapStatement(row);

      const conflict = await db.query(
        `select 1
           from billing.statement_line mine
           join billing.statement_line other
             on other.tenant_id = mine.tenant_id
            and other.charge_id = mine.charge_id
            and other.statement_id <> mine.statement_id
           join billing.statement locked
             on locked.tenant_id = other.tenant_id
            and locked.id = other.statement_id
            and locked.status = 'LOCKED'
          where mine.tenant_id = $1 and mine.statement_id = $2
          limit 1`,
        [tenantId, id],
      );
      if (conflict.rows[0]) {
        throw new AppError("CONFLICT", "a charge in this statement is already locked in another statement");
      }

      const updated = await db.query<StatementRow>(
        `update billing.statement
            set status = 'LOCKED', locked_at = now()
          where tenant_id = $1 and id = $2
          returning ${STATEMENT_COLUMNS}`,
        [tenantId, id],
      );
      return mapStatement(updated.rows[0]!);
    });
  }

  async createInvoice(tenantId: string, statementId: string): Promise<Invoice> {
    return withTransaction(this.db, async (db) => {
      const { rows } = await db.query<StatementRow>(
        `select ${STATEMENT_COLUMNS} from billing.statement
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, statementId],
      );
      const statement = rows[0];
      if (!statement) throw new AppError("NOT_FOUND", "statement not found");
      if (statement.status !== "LOCKED") {
        throw new AppError("UNPROCESSABLE", "statement must be locked before invoicing");
      }

      const existing = await db.query<InvoiceRow>(
        `select ${INVOICE_COLUMNS} from billing.invoice
          where tenant_id = $1 and statement_id = $2`,
        [tenantId, statementId],
      );
      if (existing.rows[0]) return mapInvoice(existing.rows[0]);

      const taxResult = await db.query<{
        id: string;
        name: string;
        rate_bp: number;
        inclusive: boolean;
      }>(
        `select id, name, rate_bp, inclusive
           from billing.tax_rate
          where tenant_id = $1
            and active
            and country is null
            and region is null
            and effective_from <= $2::date
            and (effective_to is null or effective_to >= $2::date)
          order by effective_from desc, created_at desc, id
          limit 1`,
        [tenantId, statement.period_end],
      );
      const taxRate = taxResult.rows[0] ?? null;
      const breakdown = taxRate
        ? computeTax(statement.total_amount, taxRate.rate_bp, taxRate.inclusive)
        : null;
      const totalAmount = breakdown ? breakdown.grossAmount : statement.total_amount;
      const taxAmount = breakdown ? breakdown.taxAmount : 0;

      const sequence = await this.reference.next(tenantId, "invoice");
      const invoiceNo = formatReference("INV", this.clock.now().getUTCFullYear(), sequence);
      const created = await db.query<InvoiceRow>(
        `insert into billing.invoice
           (id, tenant_id, statement_id, statement_no, invoice_no, customer_id,
            period_start, period_end, status, currency, total_amount, tax_amount,
            tax_rate_id, tax_rate_name)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'ISSUED', $9, $10, $11, $12, $13)
         returning ${INVOICE_COLUMNS}`,
        [
          randomUUID(),
          tenantId,
          statementId,
          statement.statement_no,
          invoiceNo,
          statement.customer_id,
          statement.period_start,
          statement.period_end,
          statement.currency,
          totalAmount,
          taxAmount,
          taxRate?.id ?? null,
          taxRate?.name ?? null,
        ],
      );
      return mapInvoice(created.rows[0]!);
    });
  }

  async listInvoices(tenantId: string, customerId?: string): Promise<Invoice[]> {
    const { rows } = await this.db.query<InvoiceRow>(
      `select ${INVOICE_COLUMNS} from billing.invoice
        where tenant_id = $1
          and ($2::uuid is null or customer_id = $2::uuid)
        order by issued_at desc, id
        limit 200`,
      [tenantId, customerId ?? null],
    );
    return rows.map(mapInvoice);
  }

  async getInvoice(tenantId: string, id: string): Promise<InvoiceDetail | null> {
    const { rows } = await this.db.query<InvoiceRow>(
      `select ${INVOICE_COLUMNS} from billing.invoice where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    if (!rows[0]) return null;
    const lines = await this.lines(this.db, tenantId, rows[0].statement_id);
    return { ...mapInvoice(rows[0]), lines };
  }

  async statementNumber(tenantId: string, id: string): Promise<string | null> {
    const { rows } = await this.db.query<{ statement_no: string }>(
      `select statement_no from billing.statement where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0]?.statement_no ?? null;
  }

  async invoiceStatementNumber(tenantId: string, id: string): Promise<string | null> {
    const { rows } = await this.db.query<{ statement_no: string }>(
      `select statement_no from billing.invoice where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0]?.statement_no ?? null;
  }

  async exportStatementCsv(tenantId: string, id: string): Promise<string | null> {
    const statement = await this.get(tenantId, id);
    if (statement === null) return null;
    const statementNo = await this.statementNumber(tenantId, id);
    return statementCsv(statement, { statementNo });
  }

  async exportInvoiceCsv(tenantId: string, id: string): Promise<string | null> {
    const invoice = await this.getInvoice(tenantId, id);
    if (invoice === null) return null;
    const statementNo = await this.invoiceStatementNumber(tenantId, id);
    return invoiceCsv(invoice, { statementNo });
  }

  /**
   * Allocate a business statement number per tenant and year. The billing-local
   * sequence keeps statement numbering independent from platform sequences.
   */
  private async nextStatementNo(db: Db, tenantId: string): Promise<string> {
    const year = this.clock.now().getUTCFullYear();
    const { rows } = await db.query<{ value: number }>(
      `insert into billing.statement_sequence (tenant_id, year, value)
       values ($1, $2, 1)
       on conflict (tenant_id, year)
       do update set value = billing.statement_sequence.value + 1
       returning value`,
      [tenantId, year],
    );
    return formatReference("ST", year, rows[0]!.value);
  }

  /**
   * Historical charges created before customer scoping may have a null
   * customer. Resolve them from the waybill through TransportPort, snapshot the
   * route/carrier and add their revenue to the margin read model. Any charge
   * that still cannot be attributed blocks statement generation instead of
   * silently disappearing from customer statements.
   */
  private async backfillMissingCustomers(
    db: Db,
    tenantId: string,
    periodStart: string,
    periodEnd: string,
    currency: string,
  ): Promise<void> {
    const { rows } = await db.query<UnassignedChargeRow>(
      `select id, order_id, waybill_no, origin_city, destination_city, carrier_id, carrier_name,
              amount, created_at
         from billing.charge
        where tenant_id = $1
          and customer_id is null
          and currency = $2
          and created_at >= $3::date
          and created_at < ($4::date + interval '1 day')
        for update`,
      [tenantId, currency, periodStart, periodEnd],
    );

    if (this.resolveCustomer) {
      for (const charge of rows) {
        const resolved = await this.resolveCustomer(tenantId, {
          orderId: charge.order_id,
          waybillNo: charge.waybill_no,
        });
        if (!resolved) continue;

        await db.query(
          `update billing.charge
              set customer_id = $3,
                  origin_city = coalesce(origin_city, $4),
                  destination_city = coalesce(destination_city, $5),
                  carrier_id = coalesce(carrier_id, $6),
                  carrier_name = coalesce(carrier_name, $7)
            where tenant_id = $1 and id = $2`,
          [
            tenantId,
            charge.id,
            resolved.customerId,
            resolved.originCity,
            resolved.destinationCity,
            resolved.carrierId,
            resolved.carrierName,
          ],
        );

        await addRevenue(db, {
          tenantId,
          customerId: resolved.customerId,
          originCity: charge.origin_city ?? resolved.originCity,
          destinationCity: charge.destination_city ?? resolved.destinationCity,
          currency,
          amount: charge.amount,
          occurredAt: charge.created_at,
        });

        if (this.events) {
          await this.events.publish(db, {
            name: "charge.created",
            tenantId,
            payload: {
              chargeId: charge.id,
              orderId: charge.order_id,
              amount: charge.amount,
              currency,
            },
          });
        }
      }
    }

    const remaining = await db.query<{ count: number }>(
      `select count(*)::int as count
         from billing.charge
        where tenant_id = $1
          and customer_id is null
          and currency = $2
          and created_at >= $3::date
          and created_at < ($4::date + interval '1 day')`,
      [tenantId, currency, periodStart, periodEnd],
    );
    const count = remaining.rows[0]?.count ?? 0;
    if (count > 0) {
      throw new AppError(
        "UNPROCESSABLE",
        `${count} charge(s) in this period have no customer; resolve them before generating a statement`,
      );
    }
  }

  private async detail(db: Db, tenantId: string, row: StatementRow): Promise<StatementDetail> {    const lines = await this.lines(db, tenantId, row.id);
    return { ...mapStatement(row), lines };
  }

  private async lines(db: Db, tenantId: string, statementId: string): Promise<StatementLine[]> {
    const { rows } = await db.query<StatementLineRow>(
      `select ${STATEMENT_LINE_COLUMNS} from billing.statement_line
        where tenant_id = $1 and statement_id = $2
        order by charge_created_at, id`,
      [tenantId, statementId],
    );
    return rows.map(mapLine);
  }
}
