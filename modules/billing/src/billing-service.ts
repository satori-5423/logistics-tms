import { randomUUID } from "node:crypto";
import type {
  BillingPort,
  Charge,
  CustomerOutstanding,
  Db,
  EventBus,
  RateBasis,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { addRevenue } from "./margin-ledger.ts";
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
  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
  ) {}

  async createCharge(input: CreateChargeInput): Promise<void> {
    if (!input.customerId) {
      throw new AppError("UNPROCESSABLE", "charge customer is required");
    }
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

      await addRevenue(db, {
        tenantId: input.tenantId,
        customerId: input.customerId,
        originCity: input.originCity ?? null,
        destinationCity: input.destinationCity ?? null,
        currency: input.amount.currency,
        amount: input.amount.amount,
        occurredAt: charge.created_at,
      });

      await this.events.publish(db, {
        name: "charge.created",
        tenantId: input.tenantId,
        payload: {
          chargeId: charge.id,
          orderId: input.orderId,
          amount: input.amount.amount,
          currency: input.amount.currency,
        },
      });
    });
  }

  async customerOutstanding(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerOutstanding[]> {
    const { rows } = await this.db.query<{ currency: string; amount: string | number }>(
      `select currency, sum(total_amount)::bigint as amount
         from billing.invoice
        where tenant_id = $1
          and customer_id = $2
          and status = 'ISSUED'
        group by currency
        order by currency`,
      [tenantId, customerId],
    );
    return rows.map((row) => ({ currency: row.currency, amount: Number(row.amount) }));
  }

  async hasCustomerReferences(tenantId: string, customerId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ referenced: boolean }>(
      `select (
         exists (select 1 from billing.carrier_cost
                  where tenant_id = $1 and customer_id = $2)
         or exists (select 1 from billing.charge
                     where tenant_id = $1 and customer_id = $2)
         or exists (select 1 from billing.credit_note
                     where tenant_id = $1 and customer_id = $2)
         or exists (select 1 from billing.invoice
                     where tenant_id = $1 and customer_id = $2)
         or exists (select 1 from billing.margin_daily
                     where tenant_id = $1 and customer_id = $2)
         or exists (select 1 from billing.rate_card
                     where tenant_id = $1 and customer_id = $2)
         or exists (select 1 from billing.statement
                     where tenant_id = $1 and customer_id = $2)
         or exists (select 1 from billing.statement_schedule
                     where tenant_id = $1 and customer_id = $2)
         or exists (select 1 from billing.surcharge_rule
                     where tenant_id = $1 and customer_id = $2)
       ) as referenced`,
      [tenantId, customerId],
    );
    return rows[0]?.referenced === true;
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
