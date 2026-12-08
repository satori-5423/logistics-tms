import { randomUUID } from "node:crypto";
import type { BillingPort, Charge, Db } from "@logistics/contracts";

interface ChargeRow {
  id: string;
  customer_id: string | null;
  order_id: string;
  waybill_no: string | null;
  description: string;
  amount: number;
  currency: string;
  created_at: Date | string;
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
    rateCardId: null,
    rateRuleId: null,
    basis: null,
    billableQuantity: null,
    unitPrice: null,
    minimumApplied: null,
    createdAt: iso(row.created_at),
  };
}

export class BillingService implements BillingPort {
  constructor(private readonly db: Db) {}

  async createCharge(input: {
    tenantId: string;
    customerId: string;
    orderId: string;
    waybillNo?: string;
    description: string;
    amount: { amount: number; currency: string };
  }): Promise<void> {
    await this.db.query(
      `insert into billing.charge
         (id, tenant_id, customer_id, order_id, waybill_no, description, amount, currency)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        randomUUID(),
        input.tenantId,
        input.customerId,
        input.orderId,
        input.waybillNo ?? null,
        input.description,
        input.amount.amount,
        input.amount.currency,
      ],
    );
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
