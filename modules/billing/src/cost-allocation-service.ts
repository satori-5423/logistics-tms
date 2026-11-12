import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import {
  allocateCost,
  type AllocationLineInput,
  type AllocationLineResult,
  type CostAllocationBasis,
} from "./cost-allocation.ts";

export interface CostAllocationRule {
  id: string;
  name: string;
  basis: CostAllocationBasis;
  active: boolean;
  createdAt: string;
}

export interface CreateCostAllocationRuleInput {
  name: string;
  basis: CostAllocationBasis;
}

export interface CostAllocationPreviewInput {
  ruleId: string;
  totalAmount: number;
  currency: string;
  rows: AllocationLineInput[];
}

export interface CostAllocationPreview {
  ruleId: string;
  basis: CostAllocationBasis;
  currency: string;
  totalAmount: number;
  totalWeight: number;
  remainderUnits: number;
  rows: AllocationLineResult[];
}

interface RuleRow {
  id: string;
  name: string;
  basis: CostAllocationBasis;
  active: boolean;
  created_at: Date | string;
}

const RULE_COLUMNS = `id, name, basis, active, created_at`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapRule(row: RuleRow): CostAllocationRule {
  return {
    id: row.id,
    name: row.name,
    basis: row.basis,
    active: row.active,
    createdAt: iso(row.created_at),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export class CostAllocationService {
  constructor(private readonly db: Db) {}

  async createRule(
    tenantId: string,
    input: CreateCostAllocationRuleInput,
  ): Promise<CostAllocationRule> {
    try {
      const { rows } = await this.db.query<RuleRow>(
        `insert into billing.cost_allocation_rule (id, tenant_id, name, basis)
         values ($1, $2, $3, $4)
         returning ${RULE_COLUMNS}`,
        [randomUUID(), tenantId, input.name, input.basis],
      );
      return mapRule(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a cost allocation rule with this name already exists");
      }
      throw error;
    }
  }

  async listRules(tenantId: string): Promise<CostAllocationRule[]> {
    const { rows } = await this.db.query<RuleRow>(
      `select ${RULE_COLUMNS} from billing.cost_allocation_rule
        where tenant_id = $1
        order by created_at desc, id`,
      [tenantId],
    );
    return rows.map(mapRule);
  }

  async archiveRule(tenantId: string, id: string): Promise<CostAllocationRule | null> {
    const { rows } = await this.db.query<RuleRow>(
      `update billing.cost_allocation_rule set active = false
        where tenant_id = $1 and id = $2
        returning ${RULE_COLUMNS}`,
      [tenantId, id],
    );
    return rows[0] ? mapRule(rows[0]) : null;
  }

  async preview(
    tenantId: string,
    input: CostAllocationPreviewInput,
  ): Promise<CostAllocationPreview> {
    const { rows } = await this.db.query<RuleRow>(
      `select ${RULE_COLUMNS} from billing.cost_allocation_rule
        where tenant_id = $1 and id = $2 and active`,
      [tenantId, input.ruleId],
    );
    const rule = rows[0];
    if (!rule) {
      throw new AppError("UNPROCESSABLE", "no active cost allocation rule found");
    }

    let allocation;
    try {
      allocation = allocateCost(input.totalAmount, rule.basis, input.rows);
    } catch (error) {
      if (error instanceof RangeError) {
        throw new AppError("UNPROCESSABLE", error.message);
      }
      throw error;
    }

    return {
      ruleId: rule.id,
      currency: input.currency.toUpperCase(),
      ...allocation,
    };
  }
}
