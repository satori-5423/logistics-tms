import { randomUUID } from "node:crypto";
import type {
  Clock,
  CreateStatementInput,
  Db,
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
import { invoiceCsv, statementCsv } from "./statement-csv.ts";

interface StatementRow {
  id: string;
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
  invoice_no: string;
  customer_id: string;
  period_start: string;
  period_end: string;
  status: string;
  currency: string;
  total_amount: number;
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

export interface StatementFilter {
  customerId?: string;
  status?: StatementStatus;
}

const STATEMENT_COLUMNS = `
  id, customer_id, period_start::text as period_start, period_end::text as period_end,
  status, currency, total_amount, charge_count, created_at, locked_at
`;

const STATEMENT_LINE_COLUMNS = `
  id, statement_id, charge_id, order_id, waybill_no, description, amount, currency, charge_created_at
`;

const INVOICE_COLUMNS = `
  id, statement_id, invoice_no, customer_id,
  period_start::text as period_start, period_end::text as period_end,
  status, currency, total_amount, issued_at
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
    invoiceNo: row.invoice_no,
    customerId: row.customer_id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: parsed.data,
    totalAmount: { amount: row.total_amount, currency: row.currency },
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
  ) {}

  async generate(tenantId: string, input: CreateStatementInput): Promise<StatementDetail> {
    if (input.periodStart > input.periodEnd) {
      throw new AppError("VALIDATION_FAILED", "periodStart must not be after periodEnd");
    }
    const currency = (input.currency ?? "CNY").toUpperCase();

    return withTransaction(this.db, async (db) => {
      const inserted = await db.query<StatementRow>(
        `insert into billing.statement
           (id, tenant_id, customer_id, period_start, period_end, currency)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (tenant_id, customer_id, period_start, period_end, currency) do nothing
         returning ${STATEMENT_COLUMNS}`,
        [randomUUID(), tenantId, input.customerId, input.periodStart, input.periodEnd, currency],
      );

      let row = inserted.rows[0];
      if (!row) {
        const existing = await db.query<StatementRow>(
          `select ${STATEMENT_COLUMNS}
             from billing.statement
            where tenant_id = $1 and customer_id = $2
              and period_start = $3 and period_end = $4 and currency = $5
            for update`,
          [tenantId, input.customerId, input.periodStart, input.periodEnd, currency],
        );
        row = existing.rows[0];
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

      const sequence = await this.reference.next(tenantId, "invoice");
      const invoiceNo = formatReference("INV", this.clock.now().getUTCFullYear(), sequence);
      const created = await db.query<InvoiceRow>(
        `insert into billing.invoice
           (id, tenant_id, statement_id, invoice_no, customer_id, period_start, period_end,
            status, currency, total_amount)
         values ($1, $2, $3, $4, $5, $6, $7, 'ISSUED', $8, $9)
         returning ${INVOICE_COLUMNS}`,
        [
          randomUUID(),
          tenantId,
          statementId,
          invoiceNo,
          statement.customer_id,
          statement.period_start,
          statement.period_end,
          statement.currency,
          statement.total_amount,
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

  async exportStatementCsv(tenantId: string, id: string): Promise<string | null> {
    const statement = await this.get(tenantId, id);
    return statement === null ? null : statementCsv(statement);
  }

  async exportInvoiceCsv(tenantId: string, id: string): Promise<string | null> {
    const invoice = await this.getInvoice(tenantId, id);
    return invoice === null ? null : invoiceCsv(invoice);
  }

  private async detail(db: Db, tenantId: string, row: StatementRow): Promise<StatementDetail> {
    const lines = await this.lines(db, tenantId, row.id);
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
