import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { isRateBasis, type RateBasis, type RateCard, type RateRule } from "./pricing.ts";

export interface CreateRateCardInput {
  tenantId: string;
  name: string;
  customerId?: string | null;
  active?: boolean;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}

export interface CreateRateRuleInput {
  tenantId: string;
  rateCardId: string;
  name: string;
  priority?: number;
  originCity?: string | null;
  destinationCity?: string | null;
  basis: RateBasis;
  unitPrice: number;
  currency?: string;
  minimumCharge?: number;
  active?: boolean;
}

interface CardRow {
  id: string;
  name: string;
  customer_id: string | null;
  active: boolean;
  effective_from: string | null;
  effective_to: string | null;
}

interface CardRuleRow {
  card_id: string;
  card_name: string;
  customer_id: string | null;
  card_active: boolean;
  effective_from: string | null;
  effective_to: string | null;
  rule_id: string | null;
  rule_name: string | null;
  priority: number | null;
  origin_city: string | null;
  destination_city: string | null;
  basis: string | null;
  unit_price: number | null;
  currency: string | null;
  minimum_charge: number | null;
  rule_active: boolean | null;
}

interface RuleRow {
  id: string;
  rate_card_id: string;
  name: string;
  priority: number;
  origin_city: string | null;
  destination_city: string | null;
  basis: string;
  unit_price: number;
  currency: string;
  minimum_charge: number;
  active: boolean;
}

function mapCard(row: CardRow): RateCard {
  return {
    id: row.id,
    name: row.name,
    customerId: row.customer_id,
    active: row.active,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    rules: [],
  };
}

function mapRule(row: RuleRow): RateRule {
  if (!isRateBasis(row.basis)) {
    throw new Error(`unknown rate basis in billing.rate_rule: ${row.basis}`);
  }
  return {
    id: row.id,
    rateCardId: row.rate_card_id,
    name: row.name,
    priority: row.priority,
    originCity: row.origin_city,
    destinationCity: row.destination_city,
    basis: row.basis,
    unitPrice: row.unit_price,
    currency: row.currency,
    minimumCharge: row.minimum_charge,
    active: row.active,
  };
}

function groupCards(rows: CardRuleRow[]): RateCard[] {
  const cards = new Map<string, RateCard>();
  for (const row of rows) {
    let card = cards.get(row.card_id);
    if (!card) {
      card = {
        id: row.card_id,
        name: row.card_name,
        customerId: row.customer_id,
        active: row.card_active,
        effectiveFrom: row.effective_from,
        effectiveTo: row.effective_to,
        rules: [],
      };
      cards.set(card.id, card);
    }
    if (row.rule_id === null || row.basis === null || row.unit_price === null) continue;
    if (!isRateBasis(row.basis)) continue;
    card.rules.push({
      id: row.rule_id,
      rateCardId: card.id,
      name: row.rule_name ?? "",
      priority: row.priority ?? 0,
      originCity: row.origin_city,
      destinationCity: row.destination_city,
      basis: row.basis,
      unitPrice: row.unit_price,
      currency: row.currency ?? "CNY",
      minimumCharge: row.minimum_charge ?? 0,
      active: row.rule_active ?? false,
    });
  }
  return [...cards.values()];
}

const CARD_RULE_SELECT = `
  select c.id            as card_id,
         c.name          as card_name,
         c.customer_id,
         c.active        as card_active,
         c.effective_from::text as effective_from,
         c.effective_to::text   as effective_to,
         r.id            as rule_id,
         r.name          as rule_name,
         r.priority,
         r.origin_city,
         r.destination_city,
         r.basis,
         r.unit_price,
         r.currency,
         r.minimum_charge,
         r.active        as rule_active
    from billing.rate_card c
    left join billing.rate_rule r
      on r.tenant_id = c.tenant_id and r.rate_card_id = c.id
`;

export class RateRepository {
  constructor(private readonly db: Db) {}

  async createCard(input: CreateRateCardInput): Promise<RateCard> {
    const { rows } = await this.db.query<CardRow>(
      `insert into billing.rate_card
         (id, tenant_id, name, customer_id, active, effective_from, effective_to)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning id, name, customer_id, active,
                 effective_from::text as effective_from, effective_to::text as effective_to`,
      [
        randomUUID(),
        input.tenantId,
        input.name,
        input.customerId ?? null,
        input.active ?? true,
        input.effectiveFrom ?? null,
        input.effectiveTo ?? null,
      ],
    );
    return mapCard(rows[0]!);
  }

  async createRule(input: CreateRateRuleInput): Promise<RateRule> {
    const { rows } = await this.db.query<RuleRow>(
      `insert into billing.rate_rule
         (id, tenant_id, rate_card_id, name, priority, origin_city, destination_city,
          basis, unit_price, currency, minimum_charge, active)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       returning id, rate_card_id, name, priority, origin_city, destination_city,
                 basis, unit_price, currency, minimum_charge, active`,
      [
        randomUUID(),
        input.tenantId,
        input.rateCardId,
        input.name,
        input.priority ?? 0,
        input.originCity ?? null,
        input.destinationCity ?? null,
        input.basis,
        input.unitPrice,
        input.currency ?? "CNY",
        input.minimumCharge ?? 0,
        input.active ?? true,
      ],
    );
    return mapRule(rows[0]!);
  }

  /** All cards of a tenant, including inactive ones, for administration. */
  async listCards(tenantId: string): Promise<RateCard[]> {
    const { rows } = await this.db.query<CardRuleRow>(
      `${CARD_RULE_SELECT}
        where c.tenant_id = $1
        order by c.id, r.priority desc, r.id`,
      [tenantId],
    );
    return groupCards(rows);
  }

  /**
   * Active cards that could apply to a shipment: the customer's own cards plus
   * the tenant-default cards, limited to the effective-date window. Rules are
   * returned together so the engine can pick the winner without extra queries.
   */
  async findApplicableCards(tenantId: string, customerId: string, asOf: string): Promise<RateCard[]> {
    const { rows } = await this.db.query<CardRuleRow>(
      `${CARD_RULE_SELECT}
        where c.tenant_id = $1
          and c.active = true
          and (c.customer_id is null or c.customer_id = $2)
          and (c.effective_from is null or c.effective_from <= $3::date)
          and (c.effective_to is null or c.effective_to >= $3::date)
        order by c.id, r.priority desc, r.id`,
      [tenantId, customerId, asOf],
    );
    return groupCards(rows);
  }
}
