import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

export interface IndexRate {
  id: string;
  name: string;
  period: string;
  percentBp: number;
  createdAt: string;
}

export interface CreateIndexRateInput {
  name: string;
  period: string;
  percentBp: number;
}

interface IndexRateRow {
  id: string;
  name: string;
  period: string;
  percent_bp: number;
  created_at: Date | string;
}

const INDEX_RATE_COLUMNS = `
  id, name, period::text as period, percent_bp, created_at
`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapIndexRate(row: IndexRateRow): IndexRate {
  return {
    id: row.id,
    name: row.name,
    period: row.period,
    percentBp: row.percent_bp,
    createdAt: iso(row.created_at),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export class IndexRateService {
  constructor(private readonly db: Db) {}

  async create(tenantId: string, input: CreateIndexRateInput): Promise<IndexRate> {
    if (!Number.isInteger(input.percentBp) || input.percentBp < 1 || input.percentBp > 10000) {
      throw new AppError("VALIDATION_FAILED", "percentBp must be between 1 and 10000");
    }
    try {
      const { rows } = await this.db.query<IndexRateRow>(
        `insert into billing.index_rate (id, tenant_id, name, period, percent_bp)
         values ($1, $2, $3, $4, $5)
         returning ${INDEX_RATE_COLUMNS}`,
        [randomUUID(), tenantId, input.name, input.period, input.percentBp],
      );
      return mapIndexRate(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "an index rate already exists for this name and period");
      }
      throw error;
    }
  }

  async list(tenantId: string): Promise<IndexRate[]> {
    const { rows } = await this.db.query<IndexRateRow>(
      `select ${INDEX_RATE_COLUMNS} from billing.index_rate
        where tenant_id = $1
        order by name, period desc, created_at desc`,
      [tenantId],
    );
    return rows.map(mapIndexRate);
  }

  /** Latest index period on or before `asOf` for one index name. */
  async latest(tenantId: string, name: string, asOf: string): Promise<IndexRate | null> {
    const { rows } = await this.db.query<IndexRateRow>(
      `select ${INDEX_RATE_COLUMNS} from billing.index_rate
        where tenant_id = $1 and name = $2 and period <= $3::date
        order by period desc, created_at desc
        limit 1`,
      [tenantId, name, asOf],
    );
    return rows[0] ? mapIndexRate(rows[0]) : null;
  }
}
