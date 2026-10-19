import { randomUUID } from "node:crypto";
import type { BillingPort, Charge, Db, RateBasis } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { isRateBasis } from "./pricing.ts";

interface ChargeRow {
  id: string;
  customer_id: string | null;
  order_id: string;
  waybill_no: string | null;
  description: string;
  amount: number;
  currency: string;
  rate_card_id: string | null;
  rate_rule_id: string | null;
  basis: string | null;
  billable_quantity: string | number | null;
  unit_price: number | null;
  minimum_applied: boolean | null;
  origin_city: string | null;
  destination_city: string | null;
  carrier_id: string | null;
  carrier_name: string | null;
  created_at: Date | string;
}

export interface CreateChargeInput {
  tenantId: string;
  customerId: string;
  orderId: string;
  waybillNo?: string;
  description: string;
  amount: { amount: number; currency: string };
  /** Distinguishes freight from future surcharge kinds; defaults to FREIGHT. */
  chargeKey?: string;
  /** Pricing snapshot. Kept even when the rate card is later changed. */
  rateCardId?: string | null;
  rateRuleId?: string | null;
  basis?: RateBasis | null;
  billableQuantity?: number | null;
  unitPrice?: number | null;
  minimumApplied?: boolean;
  /** Route and carrier snapshot taken from TransportPort at delivery time. */
  originCity?: string | null;
  destinationCity?: string | null;
  carrierId?: string | null;
  carrierName?: string | null;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapCharge(row: ChargeRow): Charge {
  return {
    id: row.id,
    customerId: row.customer_id,
    orderId: row.order_id,
    waybillNo: row.waybill_no,
    description: row.description,
    amount: { amount: row.amount, currency: row.currency },
    rateCardId: row.rate_card_id,
    rateRuleId: row.rate_rule_id,
    basis: row.basis !== null && isRateBasis(row.basis) ? row.basis : null,
    billableQuantity: row.billable_quantity === null ? null : Number(row.billable_quantity),
    unitPrice:
      row.unit_price === null ? null : { amount: row.unit_price, currency: row.currency },
    minimumApplied: row.minimum_applied,
    originCity: row.origin_city,
    destinationCity: row.destination_city,
    carrierId: row.carrier_id,
    carrierName: row.carrier_name,
    createdAt: iso(row.created_at),
  };
}

export class BillingService implements BillingPort {
  constructor(private readonly db: Db) {}

  async createCharge(input: CreateChargeInput): Promise<void> {
    await withTransaction(this.db, async (db) => {
      const { rows } = await db.query<{ id: string; created_at: Date | string }>(
        `insert into billing.charge
           (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency,
            charge_key, rate_card_id, rate_rule_id, basis, billable_quantity, unit_price,
            minimum_applied, origin_city, destination_city, carrier_id, carrier_name)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
         on conflict (tenant_id, order_id, charge_key) do nothing
         returning id, created_at`,
        [
          randomUUID(),
          input.tenantId,
          input.customerId,
          input.orderId,
          input.waybillNo ?? null,
          input.description,
          input.amount.amount,
          input.amount.currency,
          input.chargeKey ?? "FREIGHT",
          input.rateCardId ?? null,
          input.rateRuleId ?? null,
          input.basis ?? null,
          input.billableQuantity ?? null,
          input.unitPrice ?? null,
          input.minimumApplied ?? false,
          input.originCity ?? null,
          input.destinationCity ?? null,
          input.carrierId ?? null,
          input.carrierName ?? null,
        ],
      );

      const charge = rows[0];
      if (!charge) return;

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
          input.tenantId,
          input.customerId,
          input.originCity ?? "",
          input.destinationCity ?? "",
          charge.created_at,
          input.amount.currency,
          input.amount.amount,
        ],
      );
    });
  }

  async list(tenantId: string): Promise<Charge[]> {
    const { rows } = await this.db.query<ChargeRow>(
      `select * from billing.charge where tenant_id = $1 order by created_at desc limit 200`,
      [tenantId],
    );
    return rows.map(mapCharge);
  }

  async listForCustomer(tenantId: string, customerId: string): Promise<Charge[]> {
    const { rows } = await this.db.query<ChargeRow>(
      `select * from billing.charge
        where tenant_id = $1 and customer_id = $2
        order by created_at desc limit 200`,
      [tenantId, customerId],
    );
    return rows.map(mapCharge);
  }
}
