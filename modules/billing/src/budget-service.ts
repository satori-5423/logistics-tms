import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

export interface Budget {
  id: string;
  periodFrom: string;
  periodTo: string;
  currency: string;
  amount: number;
  note: string | null;
  createdAt: string;
}

export interface CreateBudgetInput {
  periodFrom: string;
  periodTo: string;
  currency: string;
  amount: number;
  note?: string | null;
}

export type UpdateBudgetInput = Partial<CreateBudgetInput>;

export interface BudgetVarianceRow {
  currency: string;
  budget: number;
  revenue: number;
  cost: number;
  /** Budget minus actual carrier cost; positive means under budget. */
  difference: number;
  /** Carrier cost divided by budget, null when no budget. */
  utilization: number | null;
}

export interface BudgetVarianceReport {
  from: string | null;
  to: string | null;
  rows: BudgetVarianceRow[];
}

interface BudgetRow {
  id: string;
  period_from: string;
  period_to: string;
  currency: string;
  amount: number;
  note: string | null;
  created_at: Date | string;
}

interface CurrencyAmountRow {
  currency: string;
  amount: number;
}

const BUDGET_COLUMNS = `
  id, period_from::text as period_from, period_to::text as period_to,
  currency, amount, note, created_at
`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapBudget(row: BudgetRow): Budget {
  return {
    id: row.id,
    periodFrom: row.period_from,
    periodTo: row.period_to,
    currency: row.currency,
    amount: row.amount,
    note: row.note,
    createdAt: iso(row.created_at),
  };
}

function assertPeriod(periodFrom: string, periodTo: string): void {
  if (periodFrom > periodTo) {
    throw new AppError("VALIDATION_FAILED", "periodFrom must not be after periodTo");
  }
}

function assertAmount(amount: number): void {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new AppError("VALIDATION_FAILED", "budget amount must be a non-negative integer");
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export class BudgetService {
  constructor(private readonly db: Db) {}

  async create(tenantId: string, input: CreateBudgetInput): Promise<Budget> {
    assertPeriod(input.periodFrom, input.periodTo);
    assertAmount(input.amount);
    try {
      const { rows } = await this.db.query<BudgetRow>(
        `insert into billing.budget
           (id, tenant_id, period_from, period_to, currency, amount, note)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning ${BUDGET_COLUMNS}`,
        [
          randomUUID(),
          tenantId,
          input.periodFrom,
          input.periodTo,
          input.currency.toUpperCase(),
          input.amount,
          input.note ?? null,
        ],
      );
      return mapBudget(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a budget already exists for this period and currency");
      }
      throw error;
    }
  }

  async list(tenantId: string): Promise<Budget[]> {
    const { rows } = await this.db.query<BudgetRow>(
      `select ${BUDGET_COLUMNS} from billing.budget
        where tenant_id = $1
        order by period_from desc, currency, id`,
      [tenantId],
    );
    return rows.map(mapBudget);
  }

  async update(tenantId: string, id: string, input: UpdateBudgetInput): Promise<Budget | null> {
    const existing = await this.db.query<BudgetRow>(
      `select ${BUDGET_COLUMNS} from billing.budget where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    const current = existing.rows[0];
    if (!current) return null;

    const periodFrom = input.periodFrom ?? current.period_from;
    const periodTo = input.periodTo ?? current.period_to;
    const amount = input.amount ?? current.amount;
    assertPeriod(periodFrom, periodTo);
    assertAmount(amount);

    const params: unknown[] = [];
    const assignments: string[] = [];
    const assign = (column: string, value: unknown): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };
    if (input.periodFrom !== undefined) assign("period_from", input.periodFrom);
    if (input.periodTo !== undefined) assign("period_to", input.periodTo);
    if (input.currency !== undefined) assign("currency", input.currency.toUpperCase());
    if (input.amount !== undefined) assign("amount", input.amount);
    if (input.note !== undefined) assign("note", input.note);
    if (assignments.length === 0) return mapBudget(current);

    params.push(tenantId);
    const tenantParam = params.length;
    params.push(id);
    const idParam = params.length;
    try {
      const { rows } = await this.db.query<BudgetRow>(
        `update billing.budget
            set ${assignments.join(", ")}
          where tenant_id = $${tenantParam} and id = $${idParam}
          returning ${BUDGET_COLUMNS}`,
        params,
      );
      return rows[0] ? mapBudget(rows[0]) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a budget already exists for this period and currency");
      }
      throw error;
    }
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const { rows } = await this.db.query<{ id: string }>(
      `delete from billing.budget where tenant_id = $1 and id = $2 returning id`,
      [tenantId, id],
    );
    return rows.length > 0;
  }

  async variance(
    tenantId: string,
    from: string | null,
    to: string | null,
  ): Promise<BudgetVarianceReport> {
    if (from && to && from > to) {
      throw new AppError("VALIDATION_FAILED", "from must not be after to");
    }

    const [budgets, revenue, cost] = await Promise.all([
      this.db.query<CurrencyAmountRow>(
        `select currency, sum(amount)::int as amount
           from billing.budget
          where tenant_id = $1
            and ($2::date is null or period_from >= $2::date)
            and ($3::date is null or period_to <= $3::date)
          group by currency`,
        [tenantId, from, to],
      ),
      this.db.query<CurrencyAmountRow>(
        `select currency, sum(amount)::int as amount
           from billing.charge
          where tenant_id = $1
            and ($2::date is null or created_at::date >= $2::date)
            and ($3::date is null or created_at::date <= $3::date)
          group by currency`,
        [tenantId, from, to],
      ),
      this.db.query<CurrencyAmountRow>(
        `select currency, sum(amount)::int as amount
           from billing.carrier_cost
          where tenant_id = $1
            and ($2::date is null or incurred_on >= $2::date)
            and ($3::date is null or incurred_on <= $3::date)
          group by currency`,
        [tenantId, from, to],
      ),
    ]);

    const currencies = new Set<string>([
      ...budgets.rows.map((row) => row.currency),
      ...revenue.rows.map((row) => row.currency),
      ...cost.rows.map((row) => row.currency),
    ]);
    const budgetByCurrency = new Map(budgets.rows.map((row) => [row.currency, row.amount]));
    const revenueByCurrency = new Map(revenue.rows.map((row) => [row.currency, row.amount]));
    const costByCurrency = new Map(cost.rows.map((row) => [row.currency, row.amount]));

    const rows = [...currencies]
      .sort()
      .map((currency) => {
        const budget = budgetByCurrency.get(currency) ?? 0;
        const actualRevenue = revenueByCurrency.get(currency) ?? 0;
        const actualCost = costByCurrency.get(currency) ?? 0;
        const difference = budget - actualCost;
        return {
          currency,
          budget,
          revenue: actualRevenue,
          cost: actualCost,
          difference,
          utilization:
            budget === 0 ? null : Math.round((actualCost / budget) * 10000) / 10000,
        };
      });

    return { from, to, rows };
  }
}
