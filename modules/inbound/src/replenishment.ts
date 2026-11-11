import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";

/**
 * Per-warehouse min/max replenishment rules and the suggestions derived from
 * current availability. Rules are module-local; no other module consumes them.
 */

const NonNegativeIntSchema = z.number().int().min(0);

export const CreateReplenishmentRuleInputSchema = z
  .object({
    warehouseId: z.string().uuid(),
    itemId: z.string().uuid(),
    minQty: NonNegativeIntSchema,
    maxQty: NonNegativeIntSchema,
  })
  .refine((value) => value.maxQty > value.minQty, {
    message: "maxQty must be greater than minQty",
    path: ["maxQty"],
  });
export type CreateReplenishmentRuleInput = z.infer<typeof CreateReplenishmentRuleInputSchema>;

export const UpdateReplenishmentRuleInputSchema = z
  .object({
    minQty: NonNegativeIntSchema.optional(),
    maxQty: NonNegativeIntSchema.optional(),
    active: z.boolean().optional(),
  })
  .refine(
    (value) => value.minQty !== undefined || value.maxQty !== undefined || value.active !== undefined,
    { message: "at least one field is required" },
  );
export type UpdateReplenishmentRuleInput = z.infer<typeof UpdateReplenishmentRuleInputSchema>;

export const ListReplenishmentRulesQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  /** Keep the raw query string; the route converts it to a boolean filter. */
  active: z.enum(["true", "false"]).optional(),
});
export type ListReplenishmentRulesQuery = z.infer<typeof ListReplenishmentRulesQuerySchema>;

export interface ReplenishmentRuleFilter {
  warehouseId?: string;
  active?: boolean;
}

/**
 * Convert the query-string `active` flag without using a zod transform, so the
 * schema's input and output types stay identical for `parseQuery`.
 */
export function toReplenishmentRuleFilter(query: ListReplenishmentRulesQuery): ReplenishmentRuleFilter {
  return {
    ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
    ...(query.active === undefined ? {} : { active: query.active === "true" }),
  };
}

export const ReplenishmentSuggestionsQuerySchema = z.object({
  warehouseId: z.string().uuid(),
});
export type ReplenishmentSuggestionsQuery = z.infer<typeof ReplenishmentSuggestionsQuerySchema>;

export interface ReplenishmentRule {
  id: string;
  warehouseId: string;
  itemId: string;
  itemName: string;
  minQty: number;
  maxQty: number;
  active: boolean;
  createdAt: string;
}

export interface ReplenishmentSuggestion {
  ruleId: string;
  warehouseId: string;
  itemId: string;
  itemName: string;
  minQty: number;
  maxQty: number;
  availableQty: number;
  suggestedQty: number;
}

interface ReplenishmentRuleRow {
  id: string;
  warehouse_id: string;
  item_id: string;
  min_qty: number;
  max_qty: number;
  active: boolean;
  created_at: Date | string;
}

interface SuggestionRow {
  rule_id: string;
  warehouse_id: string;
  item_id: string;
  min_qty: number;
  max_qty: number;
  available_qty: number | string;
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

function mapRule(row: ReplenishmentRuleRow, itemName: string): ReplenishmentRule {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    itemId: row.item_id,
    itemName,
    minQty: row.min_qty,
    maxQty: row.max_qty,
    active: row.active,
    createdAt: toIso(row.created_at),
  };
}

const RULE_COLUMNS = "id, warehouse_id, item_id, min_qty, max_qty, active, created_at";

export class ReplenishmentService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async list(tenantId: string, filter: ReplenishmentRuleFilter): Promise<ReplenishmentRule[]> {
    const { rows } = await this.db.query<ReplenishmentRuleRow>(
      `select ${RULE_COLUMNS}
         from inbound.replenishment_rule
        where tenant_id = $1
          and ($2::uuid is null or warehouse_id = $2)
          and ($3::boolean is null or active = $3)
        order by warehouse_id asc, item_id asc
        limit 500`,
      [tenantId, filter.warehouseId ?? null, filter.active ?? null],
    );
    return this.mapRules(tenantId, rows);
  }

  async create(tenantId: string, input: CreateReplenishmentRuleInput): Promise<ReplenishmentRule> {
    let id: string;
    try {
      const { rows } = await this.db.query<{ id: string }>(
        `insert into inbound.replenishment_rule
           (id, tenant_id, warehouse_id, item_id, min_qty, max_qty)
         values ($1, $2, $3, $4, $5, $6)
         returning id`,
        [randomUUID(), tenantId, input.warehouseId, input.itemId, input.minQty, input.maxQty],
      );
      id = rows[0]!.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a replenishment rule already exists for this warehouse and item", {
          warehouseId: input.warehouseId,
          itemId: input.itemId,
        });
      }
      throw error;
    }
    const rule = await this.get(tenantId, id);
    if (!rule) throw new AppError("INTERNAL", "replenishment rule disappeared after create");
    return rule;
  }

  /** Update min/max/active. The merged range must still satisfy max > min >= 0. */
  async update(tenantId: string, id: string, input: UpdateReplenishmentRuleInput): Promise<ReplenishmentRule> {
    await withTransaction(this.db, async (client) => {
      const { rows } = await client.query<ReplenishmentRuleRow>(
        `select ${RULE_COLUMNS}
           from inbound.replenishment_rule
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, id],
      );
      const rule = rows[0];
      if (!rule) throw new AppError("NOT_FOUND", "replenishment rule not found");

      const minQty = input.minQty ?? rule.min_qty;
      const maxQty = input.maxQty ?? rule.max_qty;
      if (minQty < 0 || maxQty <= minQty) {
        throw new AppError("VALIDATION_FAILED", "maxQty must be greater than minQty", {
          minQty,
          maxQty,
        });
      }
      await client.query(
        `update inbound.replenishment_rule
            set min_qty = $3, max_qty = $4, active = $5
          where tenant_id = $1 and id = $2`,
        [tenantId, id, minQty, maxQty, input.active ?? rule.active],
      );
    });
    const rule = await this.get(tenantId, id);
    if (!rule) throw new AppError("NOT_FOUND", "replenishment rule not found");
    return rule;
  }

  /** Archive a rule by setting active = false. Archiving twice is a no-op. */
  async archive(tenantId: string, id: string): Promise<ReplenishmentRule> {
    const { rows } = await this.db.query<{ id: string }>(
      `update inbound.replenishment_rule set active = false
        where tenant_id = $1 and id = $2
        returning id`,
      [tenantId, id],
    );
    if (!rows[0]) throw new AppError("NOT_FOUND", "replenishment rule not found");
    const rule = await this.get(tenantId, id);
    if (!rule) throw new AppError("NOT_FOUND", "replenishment rule not found");
    return rule;
  }

  /**
   * Items whose current available quantity (on hand minus allocated) is below
   * the active rule's minimum. The suggested quantity tops the item up to max.
   */
  async suggestions(tenantId: string, warehouseId: string): Promise<ReplenishmentSuggestion[]> {
    const { rows } = await this.db.query<SuggestionRow>(
      `select r.id as rule_id,
              r.warehouse_id,
              r.item_id,
              r.min_qty,
              r.max_qty,
              coalesce(s.available, 0)::int as available_qty
         from inbound.replenishment_rule r
         left join (
           select st.item_id,
                  sum(st.qty_on_hand - st.qty_allocated - coalesce(h.held, 0))::int as available
             from inbound.stock st
             left join (
               select stock_id, sum(quantity)::int as held
                 from inbound.stock_hold
                where tenant_id = $1 and status = 'ACTIVE'
                group by stock_id
             ) h on h.stock_id = st.id
            where st.tenant_id = $1 and st.warehouse_id = $2
            group by st.item_id
         ) s on s.item_id = r.item_id
        where r.tenant_id = $1 and r.warehouse_id = $2 and r.active = true
          and coalesce(s.available, 0) < r.min_qty
        order by (r.max_qty - coalesce(s.available, 0)) desc, r.item_id asc
        limit 500`,
      [tenantId, warehouseId],
    );
    const names = await this.itemNames(tenantId, [...new Set(rows.map((row) => row.item_id))]);
    return rows.map((row) => {
      const availableQty = Number(row.available_qty);
      return {
        ruleId: row.rule_id,
        warehouseId: row.warehouse_id,
        itemId: row.item_id,
        itemName: names.get(row.item_id) ?? row.item_id,
        minQty: row.min_qty,
        maxQty: row.max_qty,
        availableQty,
        suggestedQty: row.max_qty - availableQty,
      };
    });
  }

  private async get(tenantId: string, id: string): Promise<ReplenishmentRule | null> {
    const { rows } = await this.db.query<ReplenishmentRuleRow>(
      `select ${RULE_COLUMNS} from inbound.replenishment_rule where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    const row = rows[0];
    if (!row) return null;
    const names = await this.itemNames(tenantId, [row.item_id]);
    return mapRule(row, names.get(row.item_id) ?? row.item_id);
  }

  private async mapRules(tenantId: string, rows: ReplenishmentRuleRow[]): Promise<ReplenishmentRule[]> {
    const names = await this.itemNames(tenantId, [...new Set(rows.map((row) => row.item_id))]);
    return rows.map((row) => mapRule(row, names.get(row.item_id) ?? row.item_id));
  }
}
