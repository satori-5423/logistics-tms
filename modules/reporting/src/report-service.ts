import type { Db, ReportingSummaryQuery, ReportingSummaryRow } from "@logistics/contracts";
import { groupExpression, rangeBounds } from "./report-query.ts";

interface SummaryDbRow {
  key: string;
  order_count: string | number;
  delivered_count: string | number;
  cancelled_count: string | number;
  revenue_amount: string | number;
  currency: string;
}

/**
 * Reads the reporting read model only. Other modules are never queried here;
 * their events populate the facts.
 */
export class ReportService {
  constructor(private readonly db: Db) {}

  async summary(tenantId: string, query: ReportingSummaryQuery): Promise<ReportingSummaryRow[]> {
    const { start, end } = rangeBounds(query.from, query.to);
    const group = groupExpression(query.groupBy);
    const { rows } = await this.db.query<SummaryDbRow>(
      `select ${group} as key,
              count(distinct o.order_id) as order_count,
              count(distinct o.order_id) filter (where o.delivered_at is not null) as delivered_count,
              count(distinct o.order_id) filter (where o.cancelled_at is not null) as cancelled_count,
              coalesce(sum(r.amount), 0) as revenue_amount,
              coalesce(r.currency, 'CNY') as currency
         from reporting.order_fact o
         left join reporting.revenue_fact r
           on r.tenant_id = o.tenant_id and r.order_id = o.order_id
        where o.tenant_id = $1
          and o.created_at >= $2::timestamptz
          and o.created_at < $3::timestamptz
        group by 1, coalesce(r.currency, 'CNY')
        order by 1`,
      [tenantId, start, end],
    );
    return rows.map((row) => ({
      key: String(row.key),
      label: String(row.key),
      orderCount: Number(row.order_count),
      deliveredCount: Number(row.delivered_count),
      cancelledCount: Number(row.cancelled_count),
      revenueAmount: Number(row.revenue_amount),
      currency: String(row.currency).trim(),
    }));
  }
}
