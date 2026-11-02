import type { Db } from "@logistics/contracts";

export interface AgingRow {
  customerId: string;
  currency: string;
  /** 0-30 days since issuance. */
  days0To30: number;
  /** 31-60 days since issuance. */
  days31To60: number;
  /** 61-90 days since issuance. */
  days61To90: number;
  /** More than 90 days since issuance. */
  daysOver90: number;
  total: number;
}

export interface AgingReport {
  asOf: string;
  netDays: number;
  rows: AgingRow[];
}

interface AgingAggregateRow {
  customer_id: string;
  currency: string;
  days0_30: number;
  days31_60: number;
  days61_90: number;
  days_over_90: number;
  total: number;
}

/**
 * Unpaid receivables aging. Until a payment ledger exists, every issued invoice
 * and every locked statement without an invoice is treated as fully unpaid.
 */
export class AgingService {
  constructor(private readonly db: Db) {}

  async report(tenantId: string, asOf: string): Promise<AgingReport> {
    const { rows } = await this.db.query<AgingAggregateRow>(
      `with receivables as (
         select customer_id, currency, total_amount, issued_at::date as issued_on
           from billing.invoice
          where tenant_id = $1
            and status = 'ISSUED'
            and issued_at::date <= $2::date
         union all
         select s.customer_id, s.currency, s.total_amount, s.locked_at::date
           from billing.statement s
          where s.tenant_id = $1
            and s.status = 'LOCKED'
            and s.locked_at is not null
            and s.locked_at::date <= $2::date
            and not exists (
              select 1 from billing.invoice i
               where i.tenant_id = s.tenant_id and i.statement_id = s.id
            )
       )
       select customer_id,
              currency,
              sum(case when ($2::date - issued_on) between 0 and 30 then total_amount else 0 end)::int as days0_30,
              sum(case when ($2::date - issued_on) between 31 and 60 then total_amount else 0 end)::int as days31_60,
              sum(case when ($2::date - issued_on) between 61 and 90 then total_amount else 0 end)::int as days61_90,
              sum(case when ($2::date - issued_on) > 90 then total_amount else 0 end)::int as days_over_90,
              sum(total_amount)::int as total
         from receivables
        group by customer_id, currency
        order by customer_id, currency`,
      [tenantId, asOf],
    );

    return {
      asOf,
      netDays: 30,
      rows: rows.map((row) => ({
        customerId: row.customer_id,
        currency: row.currency,
        days0To30: row.days0_30,
        days31To60: row.days31_60,
        days61To90: row.days61_90,
        daysOver90: row.days_over_90,
        total: row.total,
      })),
    };
  }
}
