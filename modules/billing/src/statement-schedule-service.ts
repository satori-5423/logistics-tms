import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import type { StatementService } from "./statement-service.ts";
import {
  cadenceWindow,
  type CadenceWindow,
  type StatementCadence,
} from "./statement-schedule.ts";

export interface StatementSchedule {
  id: string;
  customerId: string | null;
  cadence: StatementCadence;
  nextRunOn: string;
  active: boolean;
  createdAt: string;
}

export interface CreateStatementScheduleInput {
  customerId?: string | null;
  cadence: StatementCadence;
  nextRunOn: string;
  active?: boolean;
}

export interface UpdateStatementScheduleInput {
  customerId?: string | null;
  cadence?: StatementCadence;
  nextRunOn?: string;
  active?: boolean;
}

export interface ScheduleSkip {
  customerId: string | null;
  currency: string | null;
  reason: string;
}

export interface ScheduleRunResult extends CadenceWindow {
  scheduleId: string;
  customerId: string | null;
  cadence: StatementCadence;
  generated: number;
  skipped: ScheduleSkip[];
}

export interface ScheduleRunReport {
  asOf: string;
  generated: number;
  skipped: number;
  results: ScheduleRunResult[];
}

interface ScheduleRow {
  id: string;
  customer_id: string | null;
  cadence: StatementCadence;
  next_run_on: string;
  active: boolean;
  created_at: Date | string;
}

interface DueScheduleRow {
  id: string;
  customer_id: string | null;
  cadence: StatementCadence;
  next_run_on: string;
}

interface ChargeCustomerRow {
  customer_id: string;
  currency: string;
}

interface ChargeCurrencyRow {
  currency: string;
}

const SCHEDULE_COLUMNS = `
  id, customer_id, cadence, next_run_on::text as next_run_on, active, created_at
`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapSchedule(row: ScheduleRow): StatementSchedule {
  return {
    id: row.id,
    customerId: row.customer_id,
    cadence: row.cadence,
    nextRunOn: row.next_run_on,
    active: row.active,
    createdAt: iso(row.created_at),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export class StatementScheduleService {
  constructor(
    private readonly db: Db,
    private readonly statements: StatementService,
  ) {}

  async create(
    tenantId: string,
    input: CreateStatementScheduleInput,
  ): Promise<StatementSchedule> {
    try {
      const { rows } = await this.db.query<ScheduleRow>(
        `insert into billing.statement_schedule
           (id, tenant_id, customer_id, cadence, next_run_on, active)
         values ($1, $2, $3, $4, $5, $6)
         returning ${SCHEDULE_COLUMNS}`,
        [
          randomUUID(),
          tenantId,
          input.customerId ?? null,
          input.cadence,
          input.nextRunOn,
          input.active ?? true,
        ],
      );
      return mapSchedule(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          "CONFLICT",
          "a schedule already exists for this customer and cadence",
        );
      }
      throw error;
    }
  }

  async list(tenantId: string): Promise<StatementSchedule[]> {
    const { rows } = await this.db.query<ScheduleRow>(
      `select ${SCHEDULE_COLUMNS} from billing.statement_schedule
        where tenant_id = $1
        order by next_run_on, created_at, id`,
      [tenantId],
    );
    return rows.map(mapSchedule);
  }

  async update(
    tenantId: string,
    id: string,
    input: UpdateStatementScheduleInput,
  ): Promise<StatementSchedule | null> {
    const params: unknown[] = [];
    const assignments: string[] = [];
    const assign = (column: string, value: unknown): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };
    if (input.customerId !== undefined) assign("customer_id", input.customerId);
    if (input.cadence !== undefined) assign("cadence", input.cadence);
    if (input.nextRunOn !== undefined) assign("next_run_on", input.nextRunOn);
    if (input.active !== undefined) assign("active", input.active);
    if (assignments.length === 0) {
      const existing = await this.db.query<ScheduleRow>(
        `select ${SCHEDULE_COLUMNS} from billing.statement_schedule
          where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
      return existing.rows[0] ? mapSchedule(existing.rows[0]) : null;
    }

    params.push(tenantId);
    const tenantParam = params.length;
    params.push(id);
    const idParam = params.length;
    try {
      const { rows } = await this.db.query<ScheduleRow>(
        `update billing.statement_schedule
            set ${assignments.join(", ")}
          where tenant_id = $${tenantParam} and id = $${idParam}
          returning ${SCHEDULE_COLUMNS}`,
        params,
      );
      return rows[0] ? mapSchedule(rows[0]) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          "CONFLICT",
          "a schedule already exists for this customer and cadence",
        );
      }
      throw error;
    }
  }

  async archive(tenantId: string, id: string): Promise<StatementSchedule | null> {
    const { rows } = await this.db.query<ScheduleRow>(
      `update billing.statement_schedule set active = false
        where tenant_id = $1 and id = $2
        returning ${SCHEDULE_COLUMNS}`,
      [tenantId, id],
    );
    return rows[0] ? mapSchedule(rows[0]) : null;
  }

  /**
   * Generate draft statements for active schedules due on `asOf`, then advance
   * each schedule by one cadence. One period is processed per schedule per call;
   * an external scheduler can repeat the call to catch up. Statements with no
   * charges are skipped. Rows are locked with `skip locked` so concurrent
   * callers do not process the same schedule twice.
   */
  async generateDue(tenantId: string, asOf: string): Promise<ScheduleRunReport> {
    const due = await this.db.query<DueScheduleRow>(
      `select id, customer_id, cadence, next_run_on::text as next_run_on
         from billing.statement_schedule
        where tenant_id = $1
          and active
          and next_run_on <= $2::date
        order by next_run_on, id`,
      [tenantId, asOf],
    );

    const results: ScheduleRunResult[] = [];
    let generatedTotal = 0;
    let skippedTotal = 0;

    for (const schedule of due.rows) {
      const window = cadenceWindow(schedule.cadence, schedule.next_run_on);
      const targets = await this.chargeTargets(
        this.db,
        tenantId,
        schedule.customer_id,
        window.periodStart,
        window.periodEnd,
      );
      const skipped: ScheduleSkip[] = [];
      let generated = 0;

      for (const target of targets) {
        try {
          await this.statements.generate(tenantId, {
            customerId: target.customerId,
            periodStart: window.periodStart,
            periodEnd: window.periodEnd,
            currency: target.currency,
          });
          generated += 1;
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          skipped.push({
            customerId: target.customerId,
            currency: target.currency,
            reason: error.message,
          });
        }
      }

      if (targets.length === 0) {
        skipped.push({
          customerId: schedule.customer_id,
          currency: null,
          reason: "no charges for period",
        });
      }

      // Optimistic advance: a concurrent run may have moved the schedule first.
      await this.db.query(
        `update billing.statement_schedule set next_run_on = $3
          where tenant_id = $1 and id = $2 and next_run_on = $4::date`,
        [tenantId, schedule.id, window.nextRunOn, schedule.next_run_on],
      );

      generatedTotal += generated;
      skippedTotal += skipped.length;
      results.push({
        scheduleId: schedule.id,
        customerId: schedule.customer_id,
        cadence: schedule.cadence,
        ...window,
        generated,
        skipped,
      });
    }

    return { asOf, generated: generatedTotal, skipped: skippedTotal, results };
  }

  private async chargeTargets(
    db: Db,
    tenantId: string,
    customerId: string | null,
    periodStart: string,
    periodEnd: string,
  ): Promise<Array<{ customerId: string; currency: string }>> {
    const unlocked = `
      and not exists (
        select 1
          from billing.statement_line l
          join billing.statement s
            on s.tenant_id = l.tenant_id and s.id = l.statement_id
         where l.tenant_id = c.tenant_id
           and l.charge_id = c.id
           and s.status = 'LOCKED'
      )
    `;

    if (customerId !== null) {
      const { rows } = await db.query<ChargeCurrencyRow>(
        `select distinct upper(c.currency) as currency
           from billing.charge c
          where c.tenant_id = $1
            and c.customer_id = $2
            and c.created_at >= $3::date
            and c.created_at < ($4::date + interval '1 day')
            ${unlocked}
          order by currency`,
        [tenantId, customerId, periodStart, periodEnd],
      );
      return rows.map((row) => ({ customerId, currency: row.currency }));
    }

    const { rows } = await db.query<ChargeCustomerRow>(
      `select distinct c.customer_id, upper(c.currency) as currency
         from billing.charge c
        where c.tenant_id = $1
          and c.customer_id is not null
          and c.created_at >= $2::date
          and c.created_at < ($3::date + interval '1 day')
          ${unlocked}
        order by c.customer_id, currency`,
      [tenantId, periodStart, periodEnd],
    );
    return rows.map((row) => ({ customerId: row.customer_id, currency: row.currency }));
  }
}
