import { randomUUID } from "node:crypto";
import type { Db, Money } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

export type SurchargeKind = "FIXED" | "PERCENT";

export interface SurchargeRule {
  id: string;
  customerId: string | null;
  originCity: string | null;
  destinationCity: string | null;
  kind: SurchargeKind;
  amount: Money | null;
  percentBp: number | null;
  indexName: string | null;
  validFrom: string | null;
  validTo: string | null;
  note: string;
  active: boolean;
  createdAt: string;
}

export interface CreateSurchargeRuleInput {
  customerId?: string | null;
  originCity?: string | null;
  destinationCity?: string | null;
  kind?: SurchargeKind;
  amount?: Money | null;
  percentBp?: number | null;
  indexName?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  note: string;
}

interface SurchargeRuleRow {
  id: string;
  customer_id: string | null;
  origin_city: string | null;
  destination_city: string | null;
  kind: SurchargeKind;
  amount: number | null;
  currency: string | null;
  percent_bp: number | null;
  index_name: string | null;
  valid_from: string | null;
  valid_to: string | null;
  note: string;
  active: boolean;
  created_at: Date | string;
}

const RULE_COLUMNS = `
  id, customer_id, origin_city, destination_city, kind, amount, currency,
  percent_bp, index_name,
  valid_from::text as valid_from, valid_to::text as valid_to, note, active, created_at
`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapRule(row: SurchargeRuleRow): SurchargeRule {
  return {
    id: row.id,
    customerId: row.customer_id,
    originCity: row.origin_city,
    destinationCity: row.destination_city,
    kind: row.kind,
    amount:
      row.amount === null || row.currency === null
        ? null
        : { amount: row.amount, currency: row.currency },
    percentBp: row.percent_bp,
    indexName: row.index_name,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    note: row.note,
    active: row.active,
    createdAt: iso(row.created_at),
  };
}

interface NormalizedRule {
  kind: SurchargeKind;
  amount: Money | null;
  percentBp: number | null;
  indexName: string | null;
}

function normalizeRuleInput(input: CreateSurchargeRuleInput): NormalizedRule {
  const kind = input.kind ?? "FIXED";
  const indexName = input.indexName?.trim() || null;
  const amount = input.amount ?? null;
  const percentBp = input.percentBp ?? null;

  if (kind === "FIXED") {
    if (amount === null || !Number.isInteger(amount.amount) || amount.amount <= 0) {
      throw new AppError("VALIDATION_FAILED", "FIXED rules require a positive amount");
    }
    if (percentBp !== null || indexName !== null) {
      throw new AppError("VALIDATION_FAILED", "FIXED rules do not accept percentBp or indexName");
    }
    return { kind, amount, percentBp: null, indexName: null };
  }

  if (kind !== "PERCENT") {
    throw new AppError("VALIDATION_FAILED", "unknown surcharge kind");
  }
  if (amount !== null) {
    throw new AppError("VALIDATION_FAILED", "PERCENT rules do not accept amount");
  }
  if (indexName !== null) {
    if (percentBp !== null) {
      throw new AppError(
        "VALIDATION_FAILED",
        "PERCENT rules use either percentBp or indexName, not both",
      );
    }
    return { kind, amount: null, percentBp: null, indexName };
  }
  if (percentBp === null || !Number.isInteger(percentBp) || percentBp < 1 || percentBp > 10000) {
    throw new AppError("VALIDATION_FAILED", "PERCENT rules require percentBp between 1 and 10000");
  }
  return { kind, amount: null, percentBp, indexName: null };
}

export class SurchargeService {
  constructor(private readonly db: Db) {}

  async create(tenantId: string, input: CreateSurchargeRuleInput): Promise<SurchargeRule> {
    if (input.validFrom && input.validTo && input.validFrom > input.validTo) {
      throw new AppError("VALIDATION_FAILED", "validFrom must not be after validTo");
    }
    const normalized = normalizeRuleInput(input);
    const originCity = input.originCity?.trim() || null;
    const destinationCity = input.destinationCity?.trim() || null;
    const { rows } = await this.db.query<SurchargeRuleRow>(
      `insert into billing.surcharge_rule
         (id, tenant_id, customer_id, origin_city, destination_city, kind,
          amount, currency, percent_bp, index_name, valid_from, valid_to, note)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       returning ${RULE_COLUMNS}`,
      [
        randomUUID(),
        tenantId,
        input.customerId ?? null,
        originCity,
        destinationCity,
        normalized.kind,
        normalized.amount?.amount ?? null,
        normalized.amount?.currency ?? null,
        normalized.percentBp,
        normalized.indexName,
        input.validFrom ?? null,
        input.validTo ?? null,
        input.note,
      ],
    );
    return mapRule(rows[0]!);
  }

  async list(tenantId: string): Promise<SurchargeRule[]> {
    const { rows } = await this.db.query<SurchargeRuleRow>(
      `select ${RULE_COLUMNS} from billing.surcharge_rule
        where tenant_id = $1
        order by created_at desc, id`,
      [tenantId],
    );
    return rows.map(mapRule);
  }

  async archive(tenantId: string, id: string): Promise<SurchargeRule | null> {
    const { rows } = await this.db.query<SurchargeRuleRow>(
      `update billing.surcharge_rule set active = false
        where tenant_id = $1 and id = $2
        returning ${RULE_COLUMNS}`,
      [tenantId, id],
    );
    return rows[0] ? mapRule(rows[0]) : null;
  }

  /**
   * All active rules matching the customer, route and delivery date. Every
   * match applies; there is no precedence between surcharges.
   */
  async findApplicable(
    tenantId: string,
    customerId: string,
    originCity: string | null,
    destinationCity: string | null,
    asOf: string,
  ): Promise<SurchargeRule[]> {
    const { rows } = await this.db.query<SurchargeRuleRow>(
      `select ${RULE_COLUMNS} from billing.surcharge_rule
        where tenant_id = $1
          and active = true
          and (customer_id is null or customer_id = $2)
          and (origin_city is null or lower(trim(origin_city)) = lower(trim($3::text)))
          and (destination_city is null or lower(trim(destination_city)) = lower(trim($4::text)))
          and (valid_from is null or valid_from <= $5::date)
          and (valid_to is null or valid_to >= $5::date)
        order by (customer_id is not null) desc,
                 ((origin_city is not null)::int + (destination_city is not null)::int) desc,
                 created_at, id`,
      [tenantId, customerId, originCity ?? "", destinationCity ?? "", asOf],
    );
    return rows.map(mapRule);
  }
}
