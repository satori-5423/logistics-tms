import { z } from "zod";
import type { CarrierContract, Db, MdmPort, TrackingPort } from "@logistics/contracts";
import { AppError, DateOnlySchema, IdSchema } from "@logistics/contracts";

/**
 * Read-only carrier scorecard. Everything is derived from this module's
 * waybills plus the tracking port; nothing is written and no other module's
 * tables are read.
 *
 * Counts come from the waybill status, so they are always numbers. The transit
 * average needs tracking.delivered events and is therefore `null` when the
 * carrier has no delivery events (a missing timeline is not an error).
 */

/** Upper bound on delivered waybills sampled for the transit average. */
export const SCORECARD_SAMPLE_LIMIT = 200;

const optionalDate = z
  .union([DateOnlySchema, z.literal("")])
  .optional()
  // A transform keeps the output type `string | undefined` explicit. With
  // `z.preprocess` the inferred input is `unknown`, and older zod typings
  // degrade `parseQuery`'s generic to `{}`, which breaks `tsc`.
  .transform((value) => (value === "" ? undefined : value));

export const CarrierScorecardQuerySchema = z
  .object({ from: optionalDate, to: optionalDate })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "from must be on or before to",
    path: ["from"],
  });
export type CarrierScorecardQuery = z.infer<typeof CarrierScorecardQuerySchema>;

export interface CarrierScorecard {
  carrierId: string;
  from: string | null;
  to: string | null;
  totalWaybills: number;
  deliveredWaybills: number;
  exceptionWaybills: number;
  /** Delivered waybills that had a delivery timestamp and were measured. */
  measuredDeliveries: number;
  averageTransitHours: number | null;
  /** Contract covering the scorecard `to` day (or today), from mdm. */
  contractNo: string | null;
  contractValidTo: string | null;
  /** True when an active, unarchived contract covers the judgement day. */
  contractActive: boolean;
}

export interface ContractSummary {
  contractNo: string | null;
  contractValidTo: string | null;
  contractActive: boolean;
}

/** Judgement day for the contract: `to` when given, otherwise today (UTC). */
export function contractJudgementDay(to: string | null, now: Date = new Date()): string {
  return to ?? now.toISOString().slice(0, 10);
}

export function contractSummary(contract: CarrierContract | null): ContractSummary {
  if (!contract) return { contractNo: null, contractValidTo: null, contractActive: false };
  return {
    contractNo: contract.contractNo,
    contractValidTo: contract.validTo,
    contractActive: true,
  };
}

export interface TransitSample {
  /** Waybill creation timestamp (ISO-8601). */
  createdAt: string;
  /** Earliest tracking.delivered occurrence, or null when none exists. */
  deliveredAt: string | null;
}

export function averageTransitHours(samples: TransitSample[]): {
  averageTransitHours: number | null;
  measuredDeliveries: number;
} {
  const hours: number[] = [];
  for (const sample of samples) {
    if (!sample.deliveredAt) continue;
    const elapsed = Date.parse(sample.deliveredAt) - Date.parse(sample.createdAt);
    // Ignore unparseable timestamps and clock skew that would produce a
    // negative transit time instead of poisoning the average.
    if (!Number.isFinite(elapsed) || elapsed < 0) continue;
    hours.push(elapsed / 3_600_000);
  }
  if (!hours.length) return { averageTransitHours: null, measuredDeliveries: 0 };
  const total = hours.reduce((sum, value) => sum + value, 0);
  return {
    averageTransitHours: Math.round((total / hours.length) * 100) / 100,
    measuredDeliveries: hours.length,
  };
}

interface AggregateRow {
  total: number;
  delivered: number;
  exceptions: number;
}

interface DeliveredRow {
  waybill_no: string;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export class CarrierScorecardService {
  constructor(
    private readonly db: Db,
    private readonly tracking: TrackingPort,
    private readonly mdm: MdmPort,
  ) {}

  async get(tenantId: string, carrierId: string, range: { from: string | null; to: string | null }): Promise<CarrierScorecard> {
    // Reject malformed ids before they reach the uuid cast in postgres.
    if (!IdSchema.safeParse(carrierId).success) throw new AppError("NOT_FOUND", "carrier not found");
    const carrier = await this.mdm.getCarrier(tenantId, carrierId);
    if (!carrier) throw new AppError("NOT_FOUND", "carrier not found");

    const contractDay = contractJudgementDay(range.to);
    // One aggregate query, one sample query and one mdm lookup per request;
    // the contract is resolved once, not per waybill.
    const [aggregateResult, deliveredResult, contract] = await Promise.all([
      this.db.query<AggregateRow>(
        `select count(*)::int as total,
                count(*) filter (where status = 'DELIVERED')::int as delivered,
                count(*) filter (where status = 'EXCEPTION')::int as exceptions
           from transport.waybill
          where tenant_id = $1 and carrier_id = $2
            and ($3::date is null or (created_at at time zone 'UTC')::date >= $3::date)
            and ($4::date is null or (created_at at time zone 'UTC')::date <= $4::date)`,
        [tenantId, carrierId, range.from, range.to],
      ),
      this.db.query<DeliveredRow>(
        `select waybill_no, created_at
           from transport.waybill
          where tenant_id = $1 and carrier_id = $2 and status = 'DELIVERED'
            and ($3::date is null or (created_at at time zone 'UTC')::date >= $3::date)
            and ($4::date is null or (created_at at time zone 'UTC')::date <= $4::date)
          order by created_at desc
          limit $5`,
        [tenantId, carrierId, range.from, range.to, SCORECARD_SAMPLE_LIMIT],
      ),
      this.mdm.getActiveCarrierContract(tenantId, carrierId, contractDay),
    ]);
    const aggregate = aggregateResult.rows[0] ?? { total: 0, delivered: 0, exceptions: 0 };
    const deliveredRows = deliveredResult.rows;

    const samples: TransitSample[] = await Promise.all(
      deliveredRows.map(async (row) => ({
        createdAt: iso(row.created_at),
        deliveredAt: await this.deliveredAt(tenantId, row.waybill_no),
      })),
    );
    const transit = averageTransitHours(samples);

    return {
      carrierId,
      from: range.from,
      to: range.to,
      totalWaybills: Number(aggregate.total),
      deliveredWaybills: Number(aggregate.delivered),
      exceptionWaybills: Number(aggregate.exceptions),
      measuredDeliveries: transit.measuredDeliveries,
      averageTransitHours: transit.averageTransitHours,
      ...contractSummary(contract),
    };
  }

  /** Earliest delivery event: a waybill may receive repeated DELIVERED marks. */
  private async deliveredAt(tenantId: string, waybillNo: string): Promise<string | null> {
    const events = await this.tracking.listEvents(tenantId, waybillNo);
    let earliest: string | null = null;
    for (const event of events) {
      if (event.status !== "DELIVERED") continue;
      if (earliest === null || Date.parse(event.occurredAt) < Date.parse(earliest)) {
        earliest = event.occurredAt;
      }
    }
    return earliest;
  }
}
