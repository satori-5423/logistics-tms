import { randomUUID } from "node:crypto";
import type { Clock, Db, Money, ReferencePort } from "@logistics/contracts";
import { AppError, formatReference } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";

export interface CreditNote {
  id: string;
  invoiceId: string;
  customerId: string;
  amount: Money;
  reason: string;
  creditNo: string;
  issuedAt: string;
}

export interface CreateCreditNoteInput {
  amount: Money;
  reason: string;
}

interface InvoiceRow {
  id: string;
  customer_id: string;
  currency: string;
  total_amount: number;
  status: string;
}

interface CreditNoteRow {
  id: string;
  invoice_id: string;
  customer_id: string;
  currency: string;
  amount: number;
  reason: string;
  credit_no: string;
  issued_at: Date | string;
}

const CREDIT_NOTE_COLUMNS = `
  id, invoice_id, customer_id, currency, amount, reason, credit_no, issued_at
`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapCreditNote(row: CreditNoteRow): CreditNote {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    customerId: row.customer_id,
    amount: { amount: row.amount, currency: row.currency },
    reason: row.reason,
    creditNo: row.credit_no,
    issuedAt: iso(row.issued_at),
  };
}

/**
 * Credit notes are additive red invoices. They never mutate the original
 * invoice; the cumulative note amount is capped at the invoice total.
 */
export class CreditNoteService {
  constructor(
    private readonly db: Db,
    private readonly reference: ReferencePort,
    private readonly clock: Clock,
  ) {}

  async create(
    tenantId: string,
    invoiceId: string,
    input: CreateCreditNoteInput,
  ): Promise<CreditNote> {
    if (input.amount.amount <= 0) {
      throw new AppError("VALIDATION_FAILED", "credit note amount must be positive");
    }

    return withTransaction(this.db, async (db) => {
      const invoice = await db.query<InvoiceRow>(
        `select id, customer_id, currency, total_amount, status
           from billing.invoice
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, invoiceId],
      );
      const row = invoice.rows[0];
      if (!row) throw new AppError("NOT_FOUND", "invoice not found");
      if (row.status !== "ISSUED") {
        throw new AppError("UNPROCESSABLE", "credit notes require an issued invoice");
      }
      if (input.amount.currency !== row.currency) {
        throw new AppError("UNPROCESSABLE", "credit note currency must match the invoice");
      }

      const credited = await db.query<{ total: number }>(
        `select coalesce(sum(amount), 0)::int as total
           from billing.credit_note
          where tenant_id = $1 and invoice_id = $2`,
        [tenantId, invoiceId],
      );
      const alreadyCredited = credited.rows[0]?.total ?? 0;
      if (alreadyCredited + input.amount.amount > row.total_amount) {
        throw new AppError("UNPROCESSABLE", "credit notes may not exceed the invoice amount");
      }

      const sequence = await this.reference.next(tenantId, "credit_note");
      const creditNo = formatReference("CN", this.clock.now().getUTCFullYear(), sequence);
      const created = await db.query<CreditNoteRow>(
        `insert into billing.credit_note
           (id, tenant_id, invoice_id, customer_id, currency, amount, reason, credit_no)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning ${CREDIT_NOTE_COLUMNS}`,
        [
          randomUUID(),
          tenantId,
          invoiceId,
          row.customer_id,
          row.currency,
          input.amount.amount,
          input.reason,
          creditNo,
        ],
      );
      return mapCreditNote(created.rows[0]!);
    });
  }

  async list(tenantId: string, invoiceId: string): Promise<CreditNote[]> {
    const invoice = await this.db.query(`select id from billing.invoice where tenant_id = $1 and id = $2`, [
      tenantId,
      invoiceId,
    ]);
    if (!invoice.rows[0]) throw new AppError("NOT_FOUND", "invoice not found");

    const { rows } = await this.db.query<CreditNoteRow>(
      `select ${CREDIT_NOTE_COLUMNS}
         from billing.credit_note
        where tenant_id = $1 and invoice_id = $2
        order by issued_at desc, id`,
      [tenantId, invoiceId],
    );
    return rows.map(mapCreditNote);
  }
}
