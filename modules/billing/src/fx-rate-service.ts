import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

export interface FxRate {
  id: string;
  baseCurrency: string;
  quoteCurrency: string;
  /** Numeric(18, 8) text keeps all 8 fractional digits. */
  rate: string;
  effectiveDate: string;
}

export interface UpsertFxRateInput {
  baseCurrency: string;
  quoteCurrency: string;
  rate: number;
  effectiveDate: string;
}

export interface FxRateFilter {
  base?: string;
  quote?: string;
  from?: string;
  to?: string;
}

export interface ConvertFxInput {
  from: string;
  to: string;
  amount: number;
  asOf: string;
}

export interface FxConversion {
  from: string;
  to: string;
  amount: number;
  rate: number;
  converted: number;
  asOf: string;
  effectiveDate: string;
}

interface FxRateRow {
  id: string;
  base_currency: string;
  quote_currency: string;
  rate: string;
  effective_date: string;
}

const FX_RATE_COLUMNS = `
  id, base_currency, quote_currency, rate::text as rate, effective_date::text as effective_date
`;

export function normalizeCurrency(value: string): string {
  return value.trim().toUpperCase();
}

export function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function decimalPlaces(value: number): number {
  const text = value.toString().toLowerCase();
  const [mantissa, exponentText] = text.split("e");
  const fraction = mantissa!.includes(".") ? mantissa!.split(".")[1]!.length : 0;
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  return Math.max(0, fraction - exponent);
}

function assertCurrency(value: string, field: string): string {
  const currency = normalizeCurrency(value);
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new AppError("VALIDATION_FAILED", `${field} must be a 3-letter currency code`);
  }
  return currency;
}

function assertDate(value: string, field: string): string {
  if (!isValidDateOnly(value)) {
    throw new AppError("VALIDATION_FAILED", `${field} must be a valid YYYY-MM-DD date`);
  }
  return value;
}

function assertRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new AppError("VALIDATION_FAILED", "rate must be a finite positive number");
  }
  if (rate >= 10_000_000_000) {
    throw new AppError("VALIDATION_FAILED", "rate is out of range for numeric(18, 8)");
  }
  if (decimalPlaces(rate) > 8) {
    throw new AppError("VALIDATION_FAILED", "rate supports at most 8 decimal places");
  }
  return rate.toFixed(8);
}

function mapFxRate(row: FxRateRow): FxRate {
  return {
    id: row.id,
    baseCurrency: row.base_currency.trim(),
    quoteCurrency: row.quote_currency.trim(),
    rate: row.rate,
    effectiveDate: row.effective_date,
  };
}

export class FxRateService {
  constructor(private readonly db: Db) {}

  async list(tenantId: string, filter: FxRateFilter = {}): Promise<FxRate[]> {
    const base = filter.base === undefined ? null : assertCurrency(filter.base, "base");
    const quote = filter.quote === undefined ? null : assertCurrency(filter.quote, "quote");
    const from = filter.from === undefined ? null : assertDate(filter.from, "from");
    const to = filter.to === undefined ? null : assertDate(filter.to, "to");
    if (from !== null && to !== null && from > to) {
      throw new AppError("VALIDATION_FAILED", "from must not be after to");
    }

    const { rows } = await this.db.query<FxRateRow>(
      `select ${FX_RATE_COLUMNS}
         from billing.fx_rate
        where tenant_id = $1
          and ($2::text is null or base_currency = $2)
          and ($3::text is null or quote_currency = $3)
          and ($4::date is null or effective_date >= $4::date)
          and ($5::date is null or effective_date <= $5::date)
        order by effective_date desc, base_currency, quote_currency, id`,
      [tenantId, base, quote, from, to],
    );
    return rows.map(mapFxRate);
  }

  async upsert(tenantId: string, input: UpsertFxRateInput): Promise<FxRate> {
    const base = assertCurrency(input.baseCurrency, "baseCurrency");
    const quote = assertCurrency(input.quoteCurrency, "quoteCurrency");
    const effectiveDate = assertDate(input.effectiveDate, "effectiveDate");
    const rate = assertRate(input.rate);
    if (base === quote) {
      throw new AppError("VALIDATION_FAILED", "baseCurrency and quoteCurrency must differ");
    }

    const { rows } = await this.db.query<FxRateRow>(
      `insert into billing.fx_rate
         (id, tenant_id, base_currency, quote_currency, rate, effective_date)
       values ($1, $2, $3, $4, $5::numeric, $6::date)
       on conflict (tenant_id, base_currency, quote_currency, effective_date)
       do update set rate = excluded.rate, updated_at = now()
       returning ${FX_RATE_COLUMNS}`,
      [randomUUID(), tenantId, base, quote, rate, effectiveDate],
    );
    return mapFxRate(rows[0]!);
  }

  async convert(tenantId: string, input: ConvertFxInput): Promise<FxConversion> {
    const from = assertCurrency(input.from, "from");
    const to = assertCurrency(input.to, "to");
    const asOf = assertDate(input.asOf, "asOf");
    if (!Number.isSafeInteger(input.amount)) {
      throw new AppError("VALIDATION_FAILED", "amount must be a safe integer");
    }

    if (from === to) {
      return {
        from,
        to,
        amount: input.amount,
        rate: 1,
        converted: input.amount,
        asOf,
        effectiveDate: asOf,
      };
    }

    const { rows } = await this.db.query<FxRateRow>(
      `select ${FX_RATE_COLUMNS}
         from billing.fx_rate
        where tenant_id = $1
          and base_currency = $2
          and quote_currency = $3
          and effective_date <= $4::date
        order by effective_date desc
        limit 1`,
      [tenantId, from, to, asOf],
    );
    const row = rows[0];
    if (!row) {
      throw new AppError("NOT_FOUND", "fx rate not found");
    }

    const rate = Number(row.rate);
    return {
      from,
      to,
      amount: input.amount,
      rate,
      converted: Math.round(input.amount * rate),
      asOf,
      effectiveDate: row.effective_date,
    };
  }
}
