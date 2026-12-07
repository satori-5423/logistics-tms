import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { isValidDateOnly } from "./fx-rate-service.ts";

export type DriverExpenseCategory = "TOLL" | "FUEL" | "PARKING" | "OTHER";
export type DriverExpenseStatus = "SUBMITTED" | "APPROVED" | "REJECTED";

const CATEGORIES: readonly DriverExpenseCategory[] = ["TOLL", "FUEL", "PARKING", "OTHER"];

export interface DriverExpense {
  id: string;
  waybillNo: string;
  driverUserId: string;
  category: DriverExpenseCategory;
  amount: number;
  currency: string;
  incurredOn: string;
  note: string | null;
  status: DriverExpenseStatus;
  reviewedBy: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface CreateDriverExpenseInput {
  waybillNo: string;
  driverUserId: string;
  category: DriverExpenseCategory;
  amount: number;
  currency: string;
  incurredOn: string;
  note?: string | null;
}

export interface DriverExpenseFilter {
  status?: DriverExpenseStatus;
  waybillNo?: string;
}

interface DriverExpenseRow {
  id: string;
  waybill_no: string;
  driver_user_id: string;
  category: DriverExpenseCategory;
  amount: number;
  currency: string;
  incurred_on: string;
  note: string | null;
  status: DriverExpenseStatus;
  reviewed_by: string | null;
  review_note: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
}

const EXPENSE_COLUMNS = `
  id, waybill_no, driver_user_id, category, amount, currency,
  incurred_on::text as incurred_on, note, status, reviewed_by, review_note,
  reviewed_at, created_at
`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

function mapExpense(row: DriverExpenseRow): DriverExpense {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    driverUserId: row.driver_user_id,
    category: row.category,
    amount: row.amount,
    currency: row.currency.trim(),
    incurredOn: row.incurred_on,
    note: row.note,
    status: row.status,
    reviewedBy: row.reviewed_by,
    reviewNote: row.review_note,
    reviewedAt: isoOrNull(row.reviewed_at),
    createdAt: iso(row.created_at),
  };
}

function normalizeCurrency(value: string): string {
  const currency = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new AppError("VALIDATION_FAILED", "currency must be a 3-letter code");
  }
  return currency;
}

function normalizeNote(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const note = value.trim();
  if (note.length > 500) {
    throw new AppError("VALIDATION_FAILED", "note must be at most 500 characters");
  }
  return note.length > 0 ? note : null;
}

export class DriverExpenseService {
  constructor(private readonly db: Db) {}

  async create(tenantId: string, input: CreateDriverExpenseInput): Promise<DriverExpense> {
    if (!CATEGORIES.includes(input.category)) {
      throw new AppError("VALIDATION_FAILED", "unknown expense category");
    }
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new AppError("VALIDATION_FAILED", "amount must be a positive integer");
    }
    if (input.amount > 2_147_483_647) {
      throw new AppError("VALIDATION_FAILED", "amount exceeds the integer range");
    }
    if (!isValidDateOnly(input.incurredOn)) {
      throw new AppError("VALIDATION_FAILED", "incurredOn must be a valid YYYY-MM-DD date");
    }
    const currency = normalizeCurrency(input.currency);
    const note = normalizeNote(input.note);

    const { rows } = await this.db.query<DriverExpenseRow>(
      `insert into billing.driver_expense
         (id, tenant_id, waybill_no, driver_user_id, category, amount, currency,
          incurred_on, note)
       values ($1, $2, $3, $4, $5, $6, $7, $8::date, $9)
       returning ${EXPENSE_COLUMNS}`,
      [
        randomUUID(),
        tenantId,
        input.waybillNo,
        input.driverUserId,
        input.category,
        input.amount,
        currency,
        input.incurredOn,
        note,
      ],
    );
    return mapExpense(rows[0]!);
  }

  async listForWaybill(tenantId: string, waybillNo: string): Promise<DriverExpense[]> {
    const { rows } = await this.db.query<DriverExpenseRow>(
      `select ${EXPENSE_COLUMNS} from billing.driver_expense
        where tenant_id = $1 and waybill_no = $2
        order by created_at desc, id`,
      [tenantId, waybillNo],
    );
    return rows.map(mapExpense);
  }

  async list(tenantId: string, filter: DriverExpenseFilter = {}): Promise<DriverExpense[]> {
    const { rows } = await this.db.query<DriverExpenseRow>(
      `select ${EXPENSE_COLUMNS} from billing.driver_expense
        where tenant_id = $1
          and ($2::text is null or status = $2)
          and ($3::text is null or waybill_no = $3)
        order by created_at desc, id
        limit 200`,
      [tenantId, filter.status ?? null, filter.waybillNo ?? null],
    );
    return rows.map(mapExpense);
  }

  async review(
    tenantId: string,
    id: string,
    reviewedBy: string,
    decision: "APPROVED" | "REJECTED",
    note?: string | null,
  ): Promise<DriverExpense | null> {
    const reviewNote = normalizeNote(note);
    return withTransaction(this.db, async (db) => {
      const existing = await db.query<DriverExpenseRow>(
        `select ${EXPENSE_COLUMNS} from billing.driver_expense
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, id],
      );
      const expense = existing.rows[0];
      if (!expense) return null;
      if (expense.status !== "SUBMITTED") {
        throw new AppError("CONFLICT", "driver expense is not pending review");
      }

      const { rows } = await db.query<DriverExpenseRow>(
        `update billing.driver_expense
            set status = $3, reviewed_by = $4, review_note = $5, reviewed_at = now()
          where tenant_id = $1 and id = $2
          returning ${EXPENSE_COLUMNS}`,
        [tenantId, id, decision, reviewedBy, reviewNote],
      );
      return mapExpense(rows[0]!);
    });
  }
}
