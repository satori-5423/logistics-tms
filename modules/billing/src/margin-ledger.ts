import type { Db } from "@logistics/contracts";

export interface RevenueEntry {
  tenantId: string;
  customerId: string;
  originCity: string | null;
  destinationCity: string | null;
  currency: string;
  amount: number;
  occurredAt: Date | string;
}

/** Add charge revenue to the daily margin read model. */
export async function addRevenue(db: Db, entry: RevenueEntry): Promise<void> {
  await db.query(
    `insert into billing.margin_daily
       (tenant_id, customer_id, origin_city, destination_city, period_date, currency,
        revenue_amount, cost_amount, charge_count)
     values ($1, $2, $3, $4, ($5::timestamptz)::date, $6, $7, 0, 1)
     on conflict (tenant_id, customer_id, origin_city, destination_city, period_date, currency)
     do update set revenue_amount = billing.margin_daily.revenue_amount + excluded.revenue_amount,
                   charge_count = billing.margin_daily.charge_count + excluded.charge_count,
                   updated_at = now()`,
    [
      entry.tenantId,
      entry.customerId,
      entry.originCity ?? "",
      entry.destinationCity ?? "",
      entry.occurredAt,
      entry.currency,
      entry.amount,
    ],
  );
}
