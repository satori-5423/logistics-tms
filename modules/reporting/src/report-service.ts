import type {
  Db,
  ReportingKpiQuery,
  ReportingKpiRow,
  ReportingOperationsQuery,
  ReportingOperationsRow,
  ReportingSummaryQuery,
  ReportingSummaryRow,
} from "@logistics/contracts";
import { groupExpression, operationsGroupExpression, rangeBounds } from "./report-query.ts";

interface SummaryDbRow {
  key: string;
  order_count: string | number;
  delivered_count: string | number;
  cancelled_count: string | number;
  revenue_amount: string | number;
  currency: string;
}

interface OperationsDbRow {
  key: string;
  order_count: string | number;
  shipped_count: string | number;
  delivered_count: string | number;
  cancelled_count: string | number;
  avg_ship_hours: string | number | null;
  avg_delivery_hours: string | number | null;
}

interface KpiDbRow {
  key: string;
  order_count: string | number;
  delivered_count: string | number;
  promised_delivered_count: string | number;
  on_time_delivered_count: string | number;
  perfect_order_count: string | number;
  exception_count: string | number;
}

function roundHours(value: string | number | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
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
          and ($4::uuid is null or o.customer_id = $4)
        group by 1, coalesce(r.currency, 'CNY')
        order by 1`,
      [tenantId, start, end, query.customerId ?? null],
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

  /**
   * Operational throughput by warehouse/customer/day: orders, shipped and
   * delivered counts plus average hours from creation to ship and delivery.
   * Reads only reporting.order_fact.
   */
  async operations(
    tenantId: string,
    query: ReportingOperationsQuery,
  ): Promise<ReportingOperationsRow[]> {
    const { start, end } = rangeBounds(query.from, query.to);
    const group = operationsGroupExpression(query.groupBy);
    const { rows } = await this.db.query<OperationsDbRow>(
      `select ${group} as key,
              count(*) as order_count,
              count(*) filter (where o.shipped_at is not null) as shipped_count,
              count(*) filter (where o.delivered_at is not null) as delivered_count,
              count(*) filter (where o.cancelled_at is not null) as cancelled_count,
              avg(extract(epoch from (o.shipped_at - o.created_at)) / 3600.0)
                filter (where o.shipped_at is not null) as avg_ship_hours,
              avg(extract(epoch from (o.delivered_at - o.created_at)) / 3600.0)
                filter (where o.delivered_at is not null) as avg_delivery_hours
         from reporting.order_fact o
        where o.tenant_id = $1
          and o.created_at >= $2::timestamptz
          and o.created_at < $3::timestamptz
          and ($4::uuid is null or o.customer_id = $4)
        group by 1
        order by 1`,
      [tenantId, start, end, query.customerId ?? null],
    );
    return rows.map((row) => ({
      key: String(row.key),
      label: String(row.key),
      orderCount: Number(row.order_count),
      shippedCount: Number(row.shipped_count),
      deliveredCount: Number(row.delivered_count),
      cancelledCount: Number(row.cancelled_count),
      avgShipHours: roundHours(row.avg_ship_hours),
      avgDeliveryHours: roundHours(row.avg_delivery_hours),
    }));
  }

  /**
   * On-time-in-full proxy: delivered orders whose delivery date (Asia/Shanghai)
   * is not after the carrier's promised date. Orders without a promised date
   * are excluded from the denominator; otifRate is a 0..1 fraction or null.
   * Perfect orders are on-time deliveries with no tracking exception.
   */
  async kpi(tenantId: string, query: ReportingKpiQuery): Promise<ReportingKpiRow[]> {
    const { start, end } = rangeBounds(query.from, query.to);
    const group = operationsGroupExpression(query.groupBy);
    const { rows } = await this.db.query<KpiDbRow>(
      `select ${group} as key,
              count(*) as order_count,
              count(*) filter (where o.delivered_at is not null) as delivered_count,
              count(*) filter (
                where o.delivered_at is not null and o.promised_date is not null
              ) as promised_delivered_count,
              count(*) filter (
                where o.delivered_at is not null
                  and o.promised_date is not null
                  and (o.delivered_at at time zone 'Asia/Shanghai')::date <= o.promised_date
              ) as on_time_delivered_count,
              count(*) filter (
                where o.delivered_at is not null
                  and o.promised_date is not null
                  and (o.delivered_at at time zone 'Asia/Shanghai')::date <= o.promised_date
                  and o.exception_count = 0
              ) as perfect_order_count,
              count(*) filter (where o.exception_count > 0) as exception_count
         from reporting.order_fact o
        where o.tenant_id = $1
          and o.created_at >= $2::timestamptz
          and o.created_at < $3::timestamptz
          and ($4::uuid is null or o.customer_id = $4)
        group by 1
        order by 1`,
      [tenantId, start, end, query.customerId ?? null],
    );
    return rows.map((row) => {
      const promised = Number(row.promised_delivered_count);
      const onTime = Number(row.on_time_delivered_count);
      const perfect = Number(row.perfect_order_count);
      const orders = Number(row.order_count);
      const exceptions = Number(row.exception_count);
      return {
        key: String(row.key),
        label: String(row.key),
        orderCount: orders,
        deliveredCount: Number(row.delivered_count),
        promisedDeliveredCount: promised,
        onTimeDeliveredCount: onTime,
        perfectOrderCount: perfect,
        exceptionCount: exceptions,
        otifRate: promised === 0 ? null : Math.round((onTime / promised) * 10_000) / 10_000,
        perfectOrderRate:
          promised === 0 ? null : Math.round((perfect / promised) * 10_000) / 10_000,
        exceptionRate: orders === 0 ? null : Math.round((exceptions / orders) * 10_000) / 10_000,
      };
    });
  }
}
