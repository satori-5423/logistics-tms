import type { Db, Money } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";

export type SettlementStatus = "PENDING" | "APPROVED" | "PAID" | "DISPUTED";

export interface CarrierCostSettlement {
  costId: string;
  orderId: string;
  waybillNo: string | null;
  carrierId: string | null;
  carrierName: string | null;
  customerId: string;
  amount: Money;
  incurredOn: string;
  description: string | null;
  status: SettlementStatus;
  approvedAt: string | null;
  approvedBy: string | null;
  paidAt: string | null;
  paymentReference: string | null;
  updatedAt: string;
}

export interface SettlementFilter {
  status?: SettlementStatus;
  carrierId?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export interface UpdateSettlementInput {
  status: SettlementStatus;
  paymentReference?: string | null;
}

interface SettlementRow {
  cost_id: string;
  order_id: string;
  waybill_no: string | null;
  carrier_id: string | null;
  carrier_name: string | null;
  customer_id: string;
  amount: number;
  currency: string;
  incurred_on: string;
  description: string | null;
  status: SettlementStatus;
  approved_at: Date | string | null;
  approved_by: string | null;
  paid_at: Date | string | null;
  payment_reference: string | null;
  updated_at: Date | string;
}

interface CurrentSettlementRow {
  cost_id: string;
  status: SettlementStatus;
  approved_at: Date | string | null;
  approved_by: string | null;
  paid_at: Date | string | null;
  payment_reference: string | null;
}

const SETTLEMENT_SELECT = `
  select c.id as cost_id, c.order_id, c.waybill_no, c.carrier_id, c.carrier_name,
         c.customer_id, c.amount, c.currency, c.incurred_on::text as incurred_on,
         c.description,
         coalesce(s.status, 'PENDING') as status,
         s.approved_at, s.approved_by, s.paid_at, s.payment_reference,
         coalesce(s.updated_at, c.created_at) as updated_at
    from billing.carrier_cost c
    left join billing.carrier_cost_settlement s
      on s.cost_id = c.id and s.tenant_id = c.tenant_id
`;

const NEXT_STATUSES: Record<SettlementStatus, readonly SettlementStatus[]> = {
  PENDING: ["APPROVED", "DISPUTED"],
  APPROVED: ["PAID", "DISPUTED"],
  DISPUTED: ["APPROVED"],
  PAID: [],
};

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapSettlement(row: SettlementRow): CarrierCostSettlement {
  return {
    costId: row.cost_id,
    orderId: row.order_id,
    waybillNo: row.waybill_no,
    carrierId: row.carrier_id,
    carrierName: row.carrier_name,
    customerId: row.customer_id,
    amount: { amount: row.amount, currency: row.currency },
    incurredOn: row.incurred_on,
    description: row.description,
    status: row.status,
    approvedAt: iso(row.approved_at),
    approvedBy: row.approved_by,
    paidAt: iso(row.paid_at),
    paymentReference: row.payment_reference,
    updatedAt: iso(row.updated_at)!,
  };
}

export class CarrierSettlementService {
  constructor(private readonly db: Db) {}

  async list(tenantId: string, filter: SettlementFilter = {}): Promise<CarrierCostSettlement[]> {
    if (filter.from && filter.to && filter.from > filter.to) {
      throw new AppError("VALIDATION_FAILED", "from must not be after to");
    }
    const { rows } = await this.db.query<SettlementRow>(
      `${SETTLEMENT_SELECT}
        where c.tenant_id = $1
          and ($2::text is null or coalesce(s.status, 'PENDING') = $2)
          and ($3::uuid is null or c.carrier_id = $3::uuid)
          and ($4::date is null or c.incurred_on >= $4::date)
          and ($5::date is null or c.incurred_on <= $5::date)
        order by c.incurred_on desc, c.created_at desc, c.id
        limit $6`,
      [
        tenantId,
        filter.status ?? null,
        filter.carrierId ?? null,
        filter.from ?? null,
        filter.to ?? null,
        filter.limit ?? 200,
      ],
    );
    return rows.map(mapSettlement);
  }

  async update(
    tenantId: string,
    costId: string,
    userId: string,
    input: UpdateSettlementInput,
  ): Promise<CarrierCostSettlement | null> {
    return withTransaction(this.db, async (db) => {
      const existing = await db.query<CurrentSettlementRow>(
        `select c.id as cost_id, coalesce(s.status, 'PENDING') as status,
                s.approved_at, s.approved_by, s.paid_at, s.payment_reference
           from billing.carrier_cost c
           left join billing.carrier_cost_settlement s
             on s.cost_id = c.id and s.tenant_id = c.tenant_id
          where c.tenant_id = $1 and c.id = $2
          for update of c`,
        [tenantId, costId],
      );
      const current = existing.rows[0];
      if (!current) return null;

      if (input.paymentReference !== undefined && input.status !== "PAID") {
        throw new AppError("VALIDATION_FAILED", "paymentReference is only allowed when marking PAID");
      }
      if (!NEXT_STATUSES[current.status].includes(input.status)) {
        throw new AppError(
          "CONFLICT",
          `settlement cannot move from ${current.status} to ${input.status}`,
        );
      }

      const paymentReference = input.paymentReference?.trim() || null;
      const approvedAt = input.status === "APPROVED" ? new Date() : current.approved_at;
      const approvedBy = input.status === "APPROVED" ? userId : current.approved_by;
      const paidAt = input.status === "PAID" ? new Date() : null;
      const reference = input.status === "PAID" ? paymentReference : null;

      if (input.status === "DISPUTED") {
        await db.query(
          `insert into billing.carrier_cost_settlement
             (cost_id, tenant_id, status, approved_at, approved_by, paid_at,
              payment_reference, updated_at)
           values ($1, $2, 'DISPUTED', null, null, null, null, now())
           on conflict (cost_id) do update set
             status = 'DISPUTED', approved_at = null, approved_by = null,
             paid_at = null, payment_reference = null, updated_at = now()`,
          [costId, tenantId],
        );
      } else {
        await db.query(
          `insert into billing.carrier_cost_settlement
             (cost_id, tenant_id, status, approved_at, approved_by, paid_at,
              payment_reference, updated_at)
           values ($1, $2, $3, $4, $5, $6, $7, now())
           on conflict (cost_id) do update set
             status = excluded.status, approved_at = excluded.approved_at,
             approved_by = excluded.approved_by, paid_at = excluded.paid_at,
             payment_reference = excluded.payment_reference, updated_at = now()`,
          [costId, tenantId, input.status, approvedAt, approvedBy, paidAt, reference],
        );
      }

      const { rows } = await db.query<SettlementRow>(
        `${SETTLEMENT_SELECT} where c.tenant_id = $1 and c.id = $2`,
        [tenantId, costId],
      );
      return rows[0] ? mapSettlement(rows[0]) : null;
    });
  }
}
