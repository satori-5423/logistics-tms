import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { computeTax, selectTaxRate, type TaxBreakdown } from "./tax.ts";

export interface TaxRate {
  id: string;
  name: string;
  country: string | null;
  region: string | null;
  rateBp: number;
  inclusive: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  active: boolean;
  createdAt: string;
}

export interface CreateTaxRateInput {
  name: string;
  country?: string | null;
  region?: string | null;
  rateBp: number;
  inclusive: boolean;
  effectiveFrom: string;
  effectiveTo?: string | null;
}

export type UpdateTaxRateInput = Partial<CreateTaxRateInput> & { active?: boolean };

export interface TaxPreviewInput {
  amount: number;
  currency: string;
  taxRateId?: string;
  country?: string;
  region?: string;
  asOf: string;
}

export interface TaxPreview extends TaxBreakdown {
  taxRateId: string;
  currency: string;
  rateBp: number;
  inclusive: boolean;
  amount: number;
}

interface TaxRateRow {
  id: string;
  name: string;
  country: string | null;
  region: string | null;
  rate_bp: number;
  inclusive: boolean;
  effective_from: string;
  effective_to: string | null;
  active: boolean;
  created_at: Date | string;
}

const TAX_RATE_COLUMNS = `
  id, name, country, region, rate_bp, inclusive,
  effective_from::text as effective_from, effective_to::text as effective_to,
  active, created_at
`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function normalize(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.toUpperCase();
}

function mapTaxRate(row: TaxRateRow): TaxRate {
  return {
    id: row.id,
    name: row.name,
    country: row.country,
    region: row.region,
    rateBp: row.rate_bp,
    inclusive: row.inclusive,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    active: row.active,
    createdAt: iso(row.created_at),
  };
}

function assertWindow(from: string, to: string | null): void {
  if (to !== null && from > to) {
    throw new AppError("VALIDATION_FAILED", "effectiveFrom must not be after effectiveTo");
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export class TaxService {
  constructor(private readonly db: Db) {}

  async createRate(tenantId: string, input: CreateTaxRateInput): Promise<TaxRate> {
    assertWindow(input.effectiveFrom, input.effectiveTo ?? null);
    try {
      const { rows } = await this.db.query<TaxRateRow>(
        `insert into billing.tax_rate
           (id, tenant_id, name, country, region, rate_bp, inclusive,
            effective_from, effective_to)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         returning ${TAX_RATE_COLUMNS}`,
        [
          randomUUID(),
          tenantId,
          input.name,
          normalize(input.country),
          normalize(input.region),
          input.rateBp,
          input.inclusive,
          input.effectiveFrom,
          input.effectiveTo ?? null,
        ],
      );
      return mapTaxRate(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a tax rate with this name already exists");
      }
      throw error;
    }
  }

  async listRates(tenantId: string): Promise<TaxRate[]> {
    const { rows } = await this.db.query<TaxRateRow>(
      `select ${TAX_RATE_COLUMNS} from billing.tax_rate
        where tenant_id = $1
        order by country nulls last, region nulls last, effective_from desc, id`,
      [tenantId],
    );
    return rows.map(mapTaxRate);
  }

  async updateRate(
    tenantId: string,
    id: string,
    input: UpdateTaxRateInput,
  ): Promise<TaxRate | null> {
    const existing = await this.db.query<TaxRateRow>(
      `select ${TAX_RATE_COLUMNS} from billing.tax_rate where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    const current = existing.rows[0];
    if (!current) return null;

    const effectiveFrom = input.effectiveFrom ?? current.effective_from;
    const effectiveTo =
      input.effectiveTo !== undefined ? input.effectiveTo : current.effective_to;
    assertWindow(effectiveFrom, effectiveTo);

    const params: unknown[] = [];
    const assignments: string[] = [];
    const assign = (column: string, value: unknown): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };
    if (input.name !== undefined) assign("name", input.name);
    if (input.country !== undefined) assign("country", normalize(input.country));
    if (input.region !== undefined) assign("region", normalize(input.region));
    if (input.rateBp !== undefined) assign("rate_bp", input.rateBp);
    if (input.inclusive !== undefined) assign("inclusive", input.inclusive);
    if (input.effectiveFrom !== undefined) assign("effective_from", input.effectiveFrom);
    if (input.effectiveTo !== undefined) assign("effective_to", input.effectiveTo);
    if (input.active !== undefined) assign("active", input.active);
    if (assignments.length === 0) return mapTaxRate(current);

    params.push(tenantId);
    const tenantParam = params.length;
    params.push(id);
    const idParam = params.length;
    try {
      const { rows } = await this.db.query<TaxRateRow>(
        `update billing.tax_rate
            set ${assignments.join(", ")}
          where tenant_id = $${tenantParam} and id = $${idParam}
          returning ${TAX_RATE_COLUMNS}`,
        params,
      );
      return rows[0] ? mapTaxRate(rows[0]) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a tax rate with this name already exists");
      }
      throw error;
    }
  }

  async archiveRate(tenantId: string, id: string): Promise<TaxRate | null> {
    const { rows } = await this.db.query<TaxRateRow>(
      `update billing.tax_rate set active = false
        where tenant_id = $1 and id = $2
        returning ${TAX_RATE_COLUMNS}`,
      [tenantId, id],
    );
    return rows[0] ? mapTaxRate(rows[0]) : null;
  }

  async preview(tenantId: string, input: TaxPreviewInput): Promise<TaxPreview> {
    const { rows } = await this.db.query<TaxRateRow>(
      `select ${TAX_RATE_COLUMNS} from billing.tax_rate
        where tenant_id = $1 and active`,
      [tenantId],
    );
    const rate = selectTaxRate(rows.map(mapTaxRate), {
      taxRateId: input.taxRateId,
      country: normalize(input.country) ?? undefined,
      region: normalize(input.region) ?? undefined,
      asOf: input.asOf,
    });
    if (!rate) {
      throw new AppError("UNPROCESSABLE", "no matching tax rate found");
    }

    return {
      taxRateId: rate.id,
      currency: input.currency.toUpperCase(),
      rateBp: rate.rateBp,
      inclusive: rate.inclusive,
      amount: input.amount,
      ...computeTax(input.amount, rate.rateBp, rate.inclusive),
    };
  }
}
