import { randomUUID } from "node:crypto";
import type { Money } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";

export interface CarrierCost {
  id: string;
  orderId: string;
  waybillNo: string | null;
  carrierId: string | null;
  carrierName: string | null;
  customerId: string;
  originCity: string | null;
  destinationCity: string | null;
  amount: Money;
  incurredOn: string;
  description: string | null;
  createdAt: string;
}

export interface CreateCarrierCostInput {
  orderId?: string;
  waybillNo?: string;
  carrierId?: string | null;
  carrierName?: string | null;
  amount: Money;
  incurredOn: string;
  description?: string | null;
}

export interface CarrierCostFilter {
  periodStart?: string;
  periodEnd?: string;
  customerId?: string;
  waybillNo?: string;
}

export interface MarginQuery {
  periodStart: string;
  periodEnd: string;
  customerId?: string;
  originCity?: string;
  destinationCity?: string;
  currency?: string;
}

export interface MarginRow {
  customerId: string;
  originCity: string | null;
  destinationCity: string | null;
  currency: string;
  revenue: Money;
  cost: Money;
  margin: Money;
  marginRate: number | null;
  chargeCount: number;
}

export interface MarginReport {
  periodStart: string;
  periodEnd: string;
  currency: string;
  rows: MarginRow[];
  totals: {
    revenue: Money;
    cost: Money;
    margin: Money;
    marginRate: number | null;
  };
}

interface CarrierCostRow {
  id: string;
  order_id: string;
  waybill_no: string | null;
  carrier_id: string | null;
  carrier_name: string | null;
  customer_id: string;
  origin_city: string | null;
  destination_city: string | null;
  amount: number;
  currency: string;
  incurred_on: string;
  description: string | null;
  created_at: Date | string;
}

interface ChargeSnapshotRow {
  order_id: string;
  waybill_no: string | null;
  customer_id: string | null;
  origin_city: string | null;
  destination_city: string | null;
  carrier_id: string | null;
  carrier_name: string | null;
  currency: string;
}

interface MarginAggregateRow {
  customer_id: string;
  origin_city: string;
  destination_city: string;
  currency: string;
  revenue_amount: number;
  cost_amount: number;
  charge_count: number;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapCost(row: CarrierCostRow): CarrierCost {
  return {
    id: row.id,
    orderId: row.order_id,
    waybillNo: row.waybill_no,
    carrierId: row.carrier_id,
    carrierName: row.carrier_name,
    customerId: row.customer_id,
    originCity: row.origin_city,
    destinationCity: row.destination_city,
    amount: { amount: row.amount, currency: row.currency },
    incurredOn: row.incurred_on,
    description: row.description,
    createdAt: iso(row.created_at),
  };
}

function marginRate(revenue: number, margin: number): number | null {
  if (revenue === 0) return null;
  return Math.round((margin / revenue) * 10000) / 10000;
}

const COST_COLUMNS = `
  id, order_id, waybill_no, carrier_id, carrier_name, customer_id,
  origin_city, destination_city, amount, currency, incurred_on::text as incurred_on,
  description, created_at
`;

export class CarrierCostService {
  constructor(private readonly db: Parameters<typeof withTransaction>[0]) {}

  async create(tenantId: string, input: CreateCarrierCostInput): Promise<CarrierCost> {
    return withTransaction(this.db, async (db) => {
      const conditions: string[] = [];
      const params: unknown[] = [tenantId];
      if (input.orderId !== undefined) {
        params.push(input.orderId);
        conditions.push(`c.order_id = $${params.length}`);
      }
      if (input.waybillNo !== undefined) {
        params.push(input.waybillNo);
        conditions.push(`c.waybill_no = $${params.length}`);
      }
      if (conditions.length === 0) {
        throw new AppError("VALIDATION_FAILED", "orderId or waybillNo is required");
      }

      const charges = await db.query<ChargeSnapshotRow>(
        `select c.order_id, c.waybill_no, c.customer_id, c.origin_city, c.destination_city,
                c.carrier_id, c.carrier_name, c.currency
           from billing.charge c
          where c.tenant_id = $1 and (${conditions.join(" or ")})
          order by c.created_at desc, c.id
          limit 1`,
        params,
      );
      const charge = charges.rows[0];
      if (!charge) throw new AppError("UNPROCESSABLE", "no charge found for this shipment");
      if (charge.customer_id === null) {
        throw new AppError("UNPROCESSABLE", "the matching charge has no customer");
      }
      if (input.amount.currency !== charge.currency) {
        throw new AppError("VALIDATION_FAILED", "cost currency must match the charge currency");
      }

      const created = await db.query<CarrierCostRow>(
        `insert into billing.carrier_cost
           (id, tenant_id, order_id, waybill_no, carrier_id, carrier_name, customer_id,
            origin_city, destination_city, amount, currency, incurred_on, description)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         returning ${COST_COLUMNS}`,
        [
          randomUUID(),
          tenantId,
          charge.order_id,
          charge.waybill_no,
          input.carrierId ?? charge.carrier_id,
          input.carrierName ?? charge.carrier_name,
          charge.customer_id,
          charge.origin_city,
          charge.destination_city,
          input.amount.amount,
          input.amount.currency,
          input.incurredOn,
          input.description ?? null,
        ],
      );

      await db.query(
        `insert into billing.margin_daily
           (tenant_id, customer_id, origin_city, destination_city, period_date, currency,
            revenue_amount, cost_amount, charge_count)
         values ($1, $2, $3, $4, $5::date, $6, 0, $7, 0)
         on conflict (tenant_id, customer_id, origin_city, destination_city, period_date, currency)
         do update set cost_amount = billing.margin_daily.cost_amount + excluded.cost_amount,
                       updated_at = now()`,
        [
          tenantId,
          charge.customer_id,
          charge.origin_city ?? "",
          charge.destination_city ?? "",
          input.incurredOn,
          input.amount.currency,
          input.amount.amount,
        ],
      );

      return mapCost(created.rows[0]!);
    });
  }

  async list(tenantId: string, filter: CarrierCostFilter = {}): Promise<CarrierCost[]> {
    const { rows } = await this.db.query<CarrierCostRow>(
      `select ${COST_COLUMNS}
         from billing.carrier_cost
        where tenant_id = $1
          and ($2::date is null or incurred_on >= $2::date)
          and ($3::date is null or incurred_on <= $3::date)
          and ($4::uuid is null or customer_id = $4::uuid)
          and ($5::text is null or waybill_no = $5)
        order by incurred_on desc, created_at desc, id
        limit 200`,
      [
        tenantId,
        filter.periodStart ?? null,
        filter.periodEnd ?? null,
        filter.customerId ?? null,
        filter.waybillNo ?? null,
      ],
    );
    return rows.map(mapCost);
  }
}

export class MarginService {
  constructor(private readonly db: Parameters<typeof withTransaction>[0]) {}

  async report(tenantId: string, query: MarginQuery): Promise<MarginReport> {
    if (query.periodStart > query.periodEnd) {
      throw new AppError("VALIDATION_FAILED", "periodStart must not be after periodEnd");
    }
    const currency = (query.currency ?? "CNY").toUpperCase();
    const { rows } = await this.db.query<MarginAggregateRow>(
      `select customer_id, origin_city, destination_city, currency,
              sum(revenue_amount)::int as revenue_amount,
              sum(cost_amount)::int as cost_amount,
              sum(charge_count)::int as charge_count
         from billing.margin_daily
        where tenant_id = $1
          and period_date >= $2::date
          and period_date <= $3::date
          and currency = $4
          and ($5::uuid is null or customer_id = $5::uuid)
          and ($6::text is null or origin_city = $6)
          and ($7::text is null or destination_city = $7)
        group by customer_id, origin_city, destination_city, currency
        order by customer_id, origin_city, destination_city`,
      [
        tenantId,
        query.periodStart,
        query.periodEnd,
        currency,
        query.customerId ?? null,
        query.originCity ?? null,
        query.destinationCity ?? null,
      ],
    );

    const mapped = rows.map((row) => {
      const revenue = row.revenue_amount;
      const cost = row.cost_amount;
      const margin = revenue - cost;
      return {
        customerId: row.customer_id,
        originCity: row.origin_city === "" ? null : row.origin_city,
        destinationCity: row.destination_city === "" ? null : row.destination_city,
        currency: row.currency,
        revenue: { amount: revenue, currency: row.currency },
        cost: { amount: cost, currency: row.currency },
        margin: { amount: margin, currency: row.currency },
        marginRate: marginRate(revenue, margin),
        chargeCount: row.charge_count,
      } satisfies MarginRow;
    });

    const revenue = mapped.reduce((total, row) => total + row.revenue.amount, 0);
    const cost = mapped.reduce((total, row) => total + row.cost.amount, 0);
    const margin = revenue - cost;

    return {
      periodStart: query.periodStart,
      periodEnd: query.periodEnd,
      currency,
      rows: mapped,
      totals: {
        revenue: { amount: revenue, currency },
        cost: { amount: cost, currency },
        margin: { amount: margin, currency },
        marginRate: marginRate(revenue, margin),
      },
    };
  }

  /**
   * Rebuild the read model from charges and carrier costs. Used by the admin
   * endpoint and after bulk imports; the normal write paths update it in place.
   */
  async rebuild(tenantId: string): Promise<number> {
    return withTransaction(this.db, async (db) => {
      await db.query(`delete from billing.margin_daily where tenant_id = $1`, [tenantId]);

      await db.query(
        `insert into billing.margin_daily
           (tenant_id, customer_id, origin_city, destination_city, period_date, currency,
            revenue_amount, cost_amount, charge_count)
         select tenant_id, customer_id, coalesce(origin_city, ''), coalesce(destination_city, ''),
                created_at::date, currency, sum(amount)::int, 0, count(*)::int
           from billing.charge
          where tenant_id = $1 and customer_id is not null
          group by tenant_id, customer_id, coalesce(origin_city, ''), coalesce(destination_city, ''),
                   created_at::date, currency`,
        [tenantId],
      );

      await db.query(
        `insert into billing.margin_daily
           (tenant_id, customer_id, origin_city, destination_city, period_date, currency,
            revenue_amount, cost_amount, charge_count)
         select tenant_id, customer_id, coalesce(origin_city, ''), coalesce(destination_city, ''),
                incurred_on, currency, 0, sum(amount)::int, 0
           from billing.carrier_cost
          where tenant_id = $1
          group by tenant_id, customer_id, coalesce(origin_city, ''), coalesce(destination_city, ''),
                   incurred_on, currency
         on conflict (tenant_id, customer_id, origin_city, destination_city, period_date, currency)
         do update set cost_amount = excluded.cost_amount,
                       updated_at = now()`,
        [tenantId],
      );

      const { rows } = await db.query<{ count: number }>(
        `select count(*)::int as count from billing.margin_daily where tenant_id = $1`,
        [tenantId],
      );
      return rows[0]?.count ?? 0;
    });
  }
}
