import { randomUUID } from "node:crypto";
import type {
  CreateRateCardInput,
  CreateRateRuleInput,
  Db,
  RateCard,
  RateRule,
} from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import type { z } from "zod";
import type { UpdateRateCardInputSchema, UpdateRateRuleInputSchema } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { isRateBasis, type RateCardWithRules } from "./pricing.ts";

type UpdateRateCardInput = z.infer<typeof UpdateRateCardInputSchema>;
type UpdateRateRuleInput = z.infer<typeof UpdateRateRuleInputSchema>;

interface CardRow {
  id: string;
  name: string;
  customer_id: string | null;
  active: boolean;
  effective_from: string | null;
  effective_to: string | null;
  version: number;
  status: string;
  created_at: Date | string;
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
  created_at: Date | string;
}

interface CardRuleRow {
  card_id: string;
  card_name: string;
  customer_id: string | null;
  card_active: boolean;
  card_version: number;
  card_status: string;
  effective_from: string | null;
  effective_to: string | null;
  card_created_at: Date | string;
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
  rule_created_at: Date | string | null;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapCard(row: CardRow): RateCard {
  return {
    id: row.id,
    name: row.name,
    customerId: row.customer_id,
    active: row.active,
    version: row.version,
    status: row.status as RateCard["status"],
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    createdAt: iso(row.created_at),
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
    unitPrice: { amount: row.unit_price, currency: row.currency },
    minimumCharge: { amount: row.minimum_charge, currency: row.currency },
    active: row.active,
    createdAt: iso(row.created_at),
  };
}

function groupCards(rows: CardRuleRow[]): RateCardWithRules[] {
  const cards = new Map<string, RateCardWithRules>();
  for (const row of rows) {
    let card = cards.get(row.card_id);
    if (!card) {
      card = {
        id: row.card_id,
        name: row.card_name,
        customerId: row.customer_id,
        active: row.card_active,
        version: row.card_version,
        status: row.card_status as RateCard["status"],
        effectiveFrom: row.effective_from,
        effectiveTo: row.effective_to,
        createdAt: iso(row.card_created_at),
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
      unitPrice: { amount: row.unit_price, currency: row.currency ?? "CNY" },
      minimumCharge: {
        amount: row.minimum_charge ?? 0,
        currency: row.currency ?? "CNY",
      },
      active: row.rule_active ?? false,
      createdAt: row.rule_created_at === null ? iso(row.card_created_at) : iso(row.rule_created_at),
    });
  }
  return [...cards.values()];
}

const CARD_COLUMNS = `
  id, name, customer_id, active, version, status,
  effective_from::text as effective_from, effective_to::text as effective_to, created_at
`;

const RULE_COLUMNS = `
  id, rate_card_id, name, priority, origin_city, destination_city, basis,
  unit_price, currency, minimum_charge, active, created_at
`;

const CARD_RULE_SELECT = `
  select c.id            as card_id,
         c.name          as card_name,
         c.customer_id,
         c.active        as card_active,
         c.version       as card_version,
         c.status        as card_status,
         c.effective_from::text as effective_from,
         c.effective_to::text   as effective_to,
         c.created_at    as card_created_at,
         r.id            as rule_id,
         r.name          as rule_name,
         r.priority,
         r.origin_city,
         r.destination_city,
         r.basis,
         r.unit_price,
         r.currency,
         r.minimum_charge,
         r.active        as rule_active,
         r.created_at    as rule_created_at
    from billing.rate_card c
    left join billing.rate_rule r
      on r.tenant_id = c.tenant_id and r.rate_card_id = c.id
`;

export class RateRepository {
  constructor(private readonly db: Db) {}

  async createCard(tenantId: string, input: CreateRateCardInput): Promise<RateCard> {
    const { rows } = await this.db.query<CardRow>(
      `insert into billing.rate_card
         (id, tenant_id, name, customer_id, effective_from, effective_to)
       values ($1, $2, $3, $4, $5, $6)
       returning ${CARD_COLUMNS}`,
      [
        randomUUID(),
        tenantId,
        input.name,
        input.customerId ?? null,
        input.effectiveFrom ?? null,
        input.effectiveTo ?? null,
      ],
    );
    return mapCard(rows[0]!);
  }

  async getCard(tenantId: string, id: string): Promise<RateCard | null> {
    const { rows } = await this.db.query<CardRow>(
      `select ${CARD_COLUMNS} from billing.rate_card where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapCard(rows[0]) : null;
  }

  async listCards(tenantId: string): Promise<RateCard[]> {
    const { rows } = await this.db.query<CardRow>(
      `select ${CARD_COLUMNS} from billing.rate_card
        where tenant_id = $1
        order by created_at desc, id`,
      [tenantId],
    );
    return rows.map(mapCard);
  }

  async updateCard(
    tenantId: string,
    id: string,
    input: UpdateRateCardInput,
  ): Promise<RateCard | null> {
    const params: unknown[] = [];
    const assignments: string[] = [];
    const assign = (column: string, value: unknown): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };

    if (input.name !== undefined) assign("name", input.name);
    if (input.customerId !== undefined) assign("customer_id", input.customerId);
    if (input.effectiveFrom !== undefined) assign("effective_from", input.effectiveFrom);
    if (input.effectiveTo !== undefined) assign("effective_to", input.effectiveTo);
    if (input.active !== undefined) assign("active", input.active);
    if (assignments.length === 0) return this.getCard(tenantId, id);

    params.push(tenantId);
    const tenantParam = params.length;
    params.push(id);
    const idParam = params.length;
    const { rows } = await this.db.query<CardRow>(
      `update billing.rate_card
          set ${assignments.join(", ")}
        where tenant_id = $${tenantParam} and id = $${idParam}
        returning ${CARD_COLUMNS}`,
      params,
    );
    return rows[0] ? mapCard(rows[0]) : null;
  }

  /** Copy a card and its rules into the next DRAFT version. */
  async createVersion(tenantId: string, sourceId: string): Promise<RateCard | null> {
    return withTransaction(this.db, async (db) => {
      const source = await db.query<CardRow>(
        `select ${CARD_COLUMNS} from billing.rate_card
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, sourceId],
      );
      const card = source.rows[0];
      if (!card) return null;

      const newId = randomUUID();
      const inserted = await db.query<CardRow>(
        `insert into billing.rate_card
           (id, tenant_id, name, customer_id, active, effective_from, effective_to, version, status)
         values ($1, $2, $3, $4, false, $5, $6, $7, 'DRAFT')
         returning ${CARD_COLUMNS}`,
        [
          newId,
          tenantId,
          card.name,
          card.customer_id,
          card.effective_from,
          card.effective_to,
          card.version + 1,
        ],
      );
      await db.query(
        `insert into billing.rate_rule
           (id, tenant_id, rate_card_id, name, priority, origin_city, destination_city,
            basis, unit_price, currency, minimum_charge, active)
         select gen_random_uuid(), tenant_id, $3, name, priority, origin_city, destination_city,
                basis, unit_price, currency, minimum_charge, active
           from billing.rate_rule
          where tenant_id = $1 and rate_card_id = $2`,
        [tenantId, sourceId, newId],
      );
      return mapCard(inserted.rows[0]!);
    });
  }

  submitCard(tenantId: string, id: string): Promise<RateCard | null> {
    return this.transitionCard(tenantId, id, "DRAFT", "PENDING_APPROVAL");
  }

  approveCard(tenantId: string, id: string): Promise<RateCard | null> {
    return this.transitionCard(tenantId, id, "PENDING_APPROVAL", "APPROVED");
  }

  /**
   * Activate an approved card and archive the previously active card(s) in the
   * same customer scope (including the tenant-default scope).
   */
  async activateCard(tenantId: string, id: string): Promise<RateCard | null> {
    return withTransaction(this.db, async (db) => {
      const target = await db.query<CardRow>(
        `select ${CARD_COLUMNS} from billing.rate_card
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, id],
      );
      const card = target.rows[0];
      if (!card) return null;
      if (card.status !== "APPROVED") {
        throw new AppError("CONFLICT", "rate card must be approved before activation");
      }

      await db.query(
        `select id from billing.rate_card
          where tenant_id = $1
            and customer_id is not distinct from $2
            and status = 'ACTIVE'
          order by id
          for update`,
        [tenantId, card.customer_id],
      );
      await db.query(
        `update billing.rate_card
            set status = 'ARCHIVED', active = false
          where tenant_id = $1
            and customer_id is not distinct from $2
            and status = 'ACTIVE'
            and id <> $3`,
        [tenantId, card.customer_id, id],
      );
      const updated = await db.query<CardRow>(
        `update billing.rate_card
            set status = 'ACTIVE', active = true
          where tenant_id = $1 and id = $2
          returning ${CARD_COLUMNS}`,
        [tenantId, id],
      );
      return mapCard(updated.rows[0]!);
    });
  }

  private async transitionCard(
    tenantId: string,
    id: string,
    from: string,
    to: string,
  ): Promise<RateCard | null> {
    return withTransaction(this.db, async (db) => {
      const updated = await db.query<CardRow>(
        `update billing.rate_card
            set status = $3, active = false
          where tenant_id = $1 and id = $2 and status = $4
          returning ${CARD_COLUMNS}`,
        [tenantId, id, to, from],
      );
      if (updated.rows[0]) return mapCard(updated.rows[0]);

      const existing = await db.query<{ status: string }>(
        `select status from billing.rate_card where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
      if (!existing.rows[0]) return null;
      throw new AppError("CONFLICT", `rate card must be ${from} for this transition`);
    });
  }

  async createRule(tenantId: string, input: CreateRateRuleInput): Promise<RateRule> {
    const { rows } = await this.db.query<RuleRow>(
      `insert into billing.rate_rule
         (id, tenant_id, rate_card_id, name, priority, origin_city, destination_city,
          basis, unit_price, currency, minimum_charge)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       returning ${RULE_COLUMNS}`,
      [
        randomUUID(),
        tenantId,
        input.rateCardId,
        input.name,
        input.priority ?? 0,
        input.originCity ?? null,
        input.destinationCity ?? null,
        input.basis,
        input.unitPrice.amount,
        input.unitPrice.currency,
        input.minimumCharge.amount,
      ],
    );
    return mapRule(rows[0]!);
  }

  async getRule(tenantId: string, id: string): Promise<RateRule | null> {
    const { rows } = await this.db.query<RuleRow>(
      `select ${RULE_COLUMNS} from billing.rate_rule where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapRule(rows[0]) : null;
  }

  async listRules(tenantId: string, rateCardId: string): Promise<RateRule[]> {
    const { rows } = await this.db.query<RuleRow>(
      `select ${RULE_COLUMNS} from billing.rate_rule
        where tenant_id = $1 and rate_card_id = $2
        order by priority desc, id`,
      [tenantId, rateCardId],
    );
    return rows.map(mapRule);
  }

  async updateRule(
    tenantId: string,
    id: string,
    input: UpdateRateRuleInput,
  ): Promise<RateRule | null> {
    const params: unknown[] = [];
    const assignments: string[] = [];
    const assign = (column: string, value: unknown): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };

    if (input.rateCardId !== undefined) assign("rate_card_id", input.rateCardId);
    if (input.name !== undefined) assign("name", input.name);
    if (input.priority !== undefined) assign("priority", input.priority);
    if (input.originCity !== undefined) assign("origin_city", input.originCity);
    if (input.destinationCity !== undefined) assign("destination_city", input.destinationCity);
    if (input.basis !== undefined) assign("basis", input.basis);
    if (input.unitPrice !== undefined) {
      assign("unit_price", input.unitPrice.amount);
      assign("currency", input.unitPrice.currency);
    }
    if (input.minimumCharge !== undefined) assign("minimum_charge", input.minimumCharge.amount);
    if (input.active !== undefined) assign("active", input.active);
    if (assignments.length === 0) return this.getRule(tenantId, id);

    params.push(tenantId);
    const tenantParam = params.length;
    params.push(id);
    const idParam = params.length;
    const { rows } = await this.db.query<RuleRow>(
      `update billing.rate_rule
          set ${assignments.join(", ")}
        where tenant_id = $${tenantParam} and id = $${idParam}
        returning ${RULE_COLUMNS}`,
      params,
    );
    return rows[0] ? mapRule(rows[0]) : null;
  }

  /**
   * Active cards that could apply to a shipment: the customer's own cards plus
   * the tenant-default cards, limited to the effective-date window. Rules are
   * returned together so the engine can pick the winner without extra queries.
   */
  async findApplicableCards(
    tenantId: string,
    customerId: string,
    asOf: string,
  ): Promise<RateCardWithRules[]> {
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
