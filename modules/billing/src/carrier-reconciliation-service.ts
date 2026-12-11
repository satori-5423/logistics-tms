import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

export interface CarrierReconciliationQuery {
  from?: string;
  to?: string;
  carrierId?: string;
}

export interface CarrierReconciliationRow {
  waybillNo: string;
  currency: string;
  orderId: string | null;
  customerId: string | null;
  carrierId: string | null;
  carrierName: string | null;
  originCity: string | null;
  destinationCity: string | null;
  revenue: number;
  cost: number;
  difference: number;
  hasRevenue: boolean;
  hasCost: boolean;
}

export interface CarrierReconciliationTotal {
  currency: string;
  revenue: number;
  cost: number;
  difference: number;
}

export interface CarrierReconciliationReport {
  from: string | null;
  to: string | null;
  carrierId: string | null;
  rows: CarrierReconciliationRow[];
  totals: CarrierReconciliationTotal[];
}

interface ReconciliationSqlRow {
  waybill_no: string;
  currency: string;
  order_id: string | null;
  customer_id: string | null;
  carrier_id: string | null;
  carrier_name: string | null;
  origin_city: string | null;
  destination_city: string | null;
  revenue: number;
  cost: number;
  difference: number;
  has_revenue: boolean;
  has_cost: boolean;
}

/**
 * Read-only reconciliation of customer freight (billing.charge) against
 * carrier costs (billing.carrier_cost), grouped by waybill and currency. Rows
 * with only one side are kept and flagged.
 */
export class CarrierReconciliationService {
  constructor(private readonly db: Db) {}

  async report(
    tenantId: string,
    query: CarrierReconciliationQuery,
  ): Promise<CarrierReconciliationReport> {
    if (query.from && query.to && query.from > query.to) {
      throw new AppError("VALIDATION_FAILED", "from must not be after to");
    }

    const { rows } = await this.db.query<ReconciliationSqlRow>(
      `with revenue as (
         select waybill_no,
                currency,
                sum(amount)::int as revenue,
                min(order_id::text)::uuid as order_id,
                min(customer_id::text)::uuid as customer_id,
                min(carrier_id::text)::uuid as carrier_id,
                min(carrier_name) as carrier_name,
                min(origin_city) as origin_city,
                min(destination_city) as destination_city
           from billing.charge
          where tenant_id = $1
            and waybill_no is not null
            and ($2::date is null or created_at::date >= $2::date)
            and ($3::date is null or created_at::date <= $3::date)
          group by waybill_no, currency
       ),
       cost as (
         select waybill_no,
                currency,
                sum(amount)::int as cost,
                min(order_id::text)::uuid as order_id,
                min(customer_id::text)::uuid as customer_id,
                min(carrier_id::text)::uuid as carrier_id,
                min(carrier_name) as carrier_name,
                min(origin_city) as origin_city,
                min(destination_city) as destination_city
           from billing.carrier_cost
          where tenant_id = $1
            and waybill_no is not null
            and ($2::date is null or incurred_on >= $2::date)
            and ($3::date is null or incurred_on <= $3::date)
          group by waybill_no, currency
       )
       select coalesce(r.waybill_no, c.waybill_no) as waybill_no,
              coalesce(r.currency, c.currency) as currency,
              coalesce(r.order_id, c.order_id) as order_id,
              coalesce(r.customer_id, c.customer_id) as customer_id,
              coalesce(r.carrier_id, c.carrier_id) as carrier_id,
              coalesce(r.carrier_name, c.carrier_name) as carrier_name,
              coalesce(r.origin_city, c.origin_city) as origin_city,
              coalesce(r.destination_city, c.destination_city) as destination_city,
              coalesce(r.revenue, 0)::int as revenue,
              coalesce(c.cost, 0)::int as cost,
              (coalesce(r.revenue, 0) - coalesce(c.cost, 0))::int as difference,
              (r.waybill_no is not null) as has_revenue,
              (c.waybill_no is not null) as has_cost
         from revenue r
         full outer join cost c
           on c.waybill_no = r.waybill_no and c.currency = r.currency
        where ($4::uuid is null or r.carrier_id = $4::uuid or c.carrier_id = $4::uuid)
        order by waybill_no, currency`,
      [tenantId, query.from ?? null, query.to ?? null, query.carrierId ?? null],
    );

    const mapped: CarrierReconciliationRow[] = rows.map((row) => ({
      waybillNo: row.waybill_no,
      currency: row.currency,
      orderId: row.order_id,
      customerId: row.customer_id,
      carrierId: row.carrier_id,
      carrierName: row.carrier_name,
      originCity: row.origin_city,
      destinationCity: row.destination_city,
      revenue: row.revenue,
      cost: row.cost,
      difference: row.difference,
      hasRevenue: row.has_revenue,
      hasCost: row.has_cost,
    }));

    const totals = new Map<string, CarrierReconciliationTotal>();
    for (const row of mapped) {
      const total = totals.get(row.currency) ?? {
        currency: row.currency,
        revenue: 0,
        cost: 0,
        difference: 0,
      };
      total.revenue += row.revenue;
      total.cost += row.cost;
      total.difference += row.difference;
      totals.set(row.currency, total);
    }

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      carrierId: query.carrierId ?? null,
      rows: mapped,
      totals: [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    };
  }
}
