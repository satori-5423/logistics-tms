import { randomUUID } from "node:crypto";
import type { Clock, Db, EventBus, TrackingEvent, TrackingPort, TransportPort } from "@logistics/contracts";
import { AppError, EventPayloads } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import type {
  AlertKind,
  AlertQuery,
  ClaimListQuery,
  ClaimState,
  ClaimType,
  CreateClaimInput,
  ResolveClaimInput,
  CheckGeofencesInput,
  CreateTemperatureReadingInput,
  ExceptionReportGroupBy,
  ExceptionReportQuery,
  TemperatureAlertsQuery,
  TemperatureDirection,
  TemperaturePolicyInput,
  ClaimStatus,
  CreateDeliveryAttemptInput,
  CreateGeofenceInput,
  DeliveryAttemptOutcome,
  ExceptionAction,
  ExceptionStatus,
  GeofenceDirection,
  PodKind,
  UpdateClaimInput,
} from "./schemas.ts";
import { distanceMeters } from "./geo.ts";

interface TrackingRow {
  id: string;
  waybill_no: string;
  status: string;
  location: string | null;
  note: string | null;
  occurred_at: Date | string;
  latitude: number | null;
  longitude: number | null;
}

interface PodRow {
  id: string;
  waybill_no: string;
  file_id: string;
  kind: string;
  note: string | null;
  received_by: string | null;
  captured_at: Date | string | null;
  uploaded_by: string | null;
  created_at: Date | string;
}

interface ClaimRow {
  id: string;
  waybill_no: string;
  customer_id: string;
  claim_type: string;
  description: string;
  amount: number | null;
  currency: string | null;
  status: string;
  submitted_by: string;
  reviewed_by: string | null;
  review_note: string | null;
  created_at: Date | string;
  reviewed_at: Date | string | null;
}

interface TemperaturePolicyRow {
  min_c: string | number;
  max_c: string | number;
}

interface TemperatureReadingRow {
  id: string;
  waybill_no: string;
  celsius: string | number;
  recorded_at: Date | string;
  location: string | null;
  created_at: Date | string;
}

interface TemperatureAlertRow extends TemperatureReadingRow {
  min_c: string | number;
  max_c: string | number;
}

interface TrailingRunRow {
  waybill_no: string;
  status: string;
  location: string | null;
  run_start: Date | string;
  run_end: Date | string;
}

interface DeliveryAttemptRow {
  id: string;
  waybill_no: string;
  attempted_at: Date | string;
  outcome: string;
  reason: string | null;
  note: string | null;
  created_at: Date | string;
}

interface GeofenceRow {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radius_m: number;
  created_at: Date | string;
}

interface GeofenceEventRow {
  geofence_id: string;
  direction: string;
}

interface ExceptionRow {
  id: string;
  waybill_no: string;
  event_id: string | null;
  reason: string;
  status: string;
  resolution: string | null;
  note: string | null;
  opened_at: Date | string;
  resolved_at: Date | string | null;
  claim_status: string | null;
  claim_note: string | null;
  claim_updated_at: Date | string | null;
  updated_at: Date | string;
}

interface ExceptionActionRow {
  id: string;
  exception_id: string;
  action: string;
  note: string | null;
  actor_user_id: string | null;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

export function mapTrackingEvent(row: TrackingRow): TrackingEvent {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    status: row.status,
    location: row.location,
    note: row.note,
    occurredAt: iso(row.occurred_at),
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
  };
}

export interface PodRecord {
  id: string;
  waybillNo: string;
  fileId: string;
  kind: PodKind;
  note: string | null;
  receivedBy: string | null;
  capturedAt: string | null;
  uploadedBy: string | null;
  createdAt: string;
}

export function mapPod(row: PodRow): PodRecord {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    fileId: row.file_id,
    kind: row.kind as PodKind,
    note: row.note,
    receivedBy: row.received_by,
    capturedAt: isoOrNull(row.captured_at),
    uploadedBy: row.uploaded_by,
    createdAt: iso(row.created_at),
  };
}

export interface ClaimRecord {
  id: string;
  waybillNo: string;
  customerId: string;
  claimType: ClaimType;
  description: string;
  amount: number | null;
  currency: string | null;
  status: ClaimState;
  submittedBy: string;
  reviewedBy: string | null;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export function mapClaim(row: ClaimRow): ClaimRecord {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    customerId: row.customer_id,
    claimType: row.claim_type as ClaimType,
    description: row.description,
    amount: row.amount,
    currency: row.currency?.trimEnd() ?? null,
    status: row.status as ClaimState,
    submittedBy: row.submitted_by,
    reviewedBy: row.reviewed_by,
    reviewNote: row.review_note,
    createdAt: iso(row.created_at),
    reviewedAt: isoOrNull(row.reviewed_at),
  };
}

export interface TemperaturePolicy {
  minC: number;
  maxC: number;
}

export interface TemperatureReadingRecord {
  id: string;
  waybillNo: string;
  celsius: number;
  recordedAt: string;
  location: string | null;
  createdAt: string;
}

export function mapTemperatureReading(row: TemperatureReadingRow): TemperatureReadingRecord {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    celsius: Number(row.celsius),
    recordedAt: iso(row.recorded_at),
    location: row.location,
    createdAt: iso(row.created_at),
  };
}

export interface TemperatureAlert {
  id: string;
  waybillNo: string;
  celsius: number;
  recordedAt: string;
  location: string | null;
  direction: TemperatureDirection;
  minC: number;
  maxC: number;
}

export interface ExceptionReportBucket {
  key: string | null;
  count: number;
}

export interface ExceptionReport {
  from: string | null;
  to: string | null;
  groupBy: ExceptionReportGroupBy;
  total: number;
  rows: ExceptionReportBucket[];
}

const REPORT_TZ_OFFSET = "+08:00";
const REPORT_DAY_MS = 86_400_000;

function exceptionReportRange(query: ExceptionReportQuery): { start: string | null; end: string | null } {
  const start = query.from
    ? new Date(`${query.from}T00:00:00${REPORT_TZ_OFFSET}`).toISOString()
    : null;
  const end = query.to
    ? new Date(new Date(`${query.to}T00:00:00${REPORT_TZ_OFFSET}`).getTime() + REPORT_DAY_MS).toISOString()
    : null;
  return { start, end };
}

function sortReportBuckets(rows: ExceptionReportBucket[]): ExceptionReportBucket[] {
  return rows.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.key === null && b.key === null) return 0;
    if (a.key === null) return 1;
    if (b.key === null) return -1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}

export interface TrackingAlert {
  waybillNo: string;
  kind: AlertKind;
  lastStatus: string;
  lastLocation: string | null;
  /** Start of the stale window or of the dwell run, ISO timestamp. */
  since: string;
  /** Hours elapsed since `since`, rounded to two decimals. */
  hours: number;
}

export interface DeliveryAttemptRecord {
  id: string;
  waybillNo: string;
  attemptedAt: string;
  outcome: DeliveryAttemptOutcome;
  reason: string | null;
  note: string | null;
  createdAt: string;
}

export function mapDeliveryAttempt(row: DeliveryAttemptRow): DeliveryAttemptRecord {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    attemptedAt: iso(row.attempted_at),
    outcome: row.outcome as DeliveryAttemptOutcome,
    reason: row.reason,
    note: row.note,
    createdAt: iso(row.created_at),
  };
}

export interface GeofenceRecord {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  createdAt: string;
}

export function mapGeofence(row: GeofenceRow): GeofenceRecord {
  return {
    id: row.id,
    name: row.name,
    latitude: row.latitude,
    longitude: row.longitude,
    radiusM: row.radius_m,
    createdAt: iso(row.created_at),
  };
}

export interface GeofenceMatch {
  geofenceId: string;
  name: string;
  inside: boolean;
  /** Transition triggered by this check, null when the state did not change. */
  direction: GeofenceDirection | null;
}

export interface GeofenceCheckResult {
  waybillNo: string;
  occurredAt: string;
  fences: GeofenceMatch[];
}

export type EtaBasis = "DELIVERED" | "ESTIMATE" | "UNKNOWN";

export interface EtaForecast {
  waybillNo: string;
  /** ISO timestamp when delivered, calendar date when estimated, null when unknown. */
  eta: string | null;
  basis: EtaBasis;
}

export interface SlaReport {
  waybillNo: string;
  /** Calendar date from the transport waybill, or null when no SLA exists. */
  expectedDate: string | null;
  /** Latest delivery event timestamp, null while the waybill is not delivered. */
  deliveredAt: string | null;
  /** True when delivery happened (or current time is) past the end of the expected date. */
  breached: boolean;
  /** Hours past the deadline, 0 when on time, null when there is no expected date. */
  hoursLate: number | null;
}

/**
 * Business dates use Asia/Shanghai (UTC+8, no DST), matching reports and file
 * dates elsewhere in the project. End of day is therefore 15:59:59.999Z.
 */
const BUSINESS_TZ_OFFSET_HOURS = 8;

/** End of the expected business date, or null for missing/invalid dates. */
function expectedDeadlineMs(expectedDate: string | null): number | null {
  if (!expectedDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expectedDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const deadline = Date.UTC(year, month - 1, day, 23 - BUSINESS_TZ_OFFSET_HOURS, 59, 59, 999);
  const check = new Date(deadline);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return deadline;
}

function roundHours(ms: number): number {
  return Math.round((ms / 3_600_000) * 100) / 100;
}

export interface PodPolicy {
  requirePodOnDelivery: boolean;
}

export interface TrackingExceptionRecord {
  id: string;
  waybillNo: string;
  eventId: string | null;
  reason: string;
  status: ExceptionStatus;
  resolution: string | null;
  note: string | null;
  openedAt: string;
  resolvedAt: string | null;
  claimStatus: ClaimStatus;
  claimNote: string | null;
  claimUpdatedAt: string | null;
  updatedAt: string;
}

export function mapException(row: ExceptionRow): TrackingExceptionRecord {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    eventId: row.event_id,
    reason: row.reason,
    status: row.status as ExceptionStatus,
    resolution: row.resolution,
    note: row.note,
    openedAt: iso(row.opened_at),
    resolvedAt: isoOrNull(row.resolved_at),
    claimStatus: (row.claim_status ?? "NONE") as ClaimStatus,
    claimNote: row.claim_note,
    claimUpdatedAt: isoOrNull(row.claim_updated_at),
    updatedAt: iso(row.updated_at),
  };
}

export interface ExceptionActionRecord {
  id: string;
  exceptionId: string;
  action: ExceptionAction;
  note: string | null;
  actorUserId: string | null;
  createdAt: string;
}

export function mapExceptionAction(row: ExceptionActionRow): ExceptionActionRecord {
  return {
    id: row.id,
    exceptionId: row.exception_id,
    action: row.action as ExceptionAction,
    note: row.note,
    actorUserId: row.actor_user_id,
    createdAt: iso(row.created_at),
  };
}

export interface CreatePodInput {
  fileId: string;
  kind: PodKind;
  note?: string | undefined;
  receivedBy?: string | undefined;
  capturedAt?: string | undefined;
  uploadedBy?: string | undefined;
}

export interface ListExceptionsFilter {
  status?: ExceptionStatus | undefined;
  waybillNo?: string | undefined;
  limit?: number | undefined;
}

interface ExceptionTransition {
  status: ExceptionStatus;
  resolution: string | null;
  resolved: boolean;
}

function transitionFor(status: ExceptionStatus, action: ExceptionAction): ExceptionTransition {
  switch (action) {
    case "NOTE":
      return { status, resolution: null, resolved: false };
    case "REDELIVER":
      return { status: "IN_PROGRESS", resolution: null, resolved: false };
    case "RETURN":
    case "CLAIM":
      return { status: "RESOLVED", resolution: action, resolved: true };
  }
}

export class TrackingService implements TrackingPort {
  constructor(
    private readonly db: Db,
    private readonly transport: TransportPort,
    private readonly events: EventBus,
    private readonly clock: Clock = { now: () => new Date() },
  ) {}

  async appendEvent(tenantId: string, event: Omit<TrackingEvent, "id">): Promise<TrackingEvent> {
    const waybill = await this.transport.getByWaybillNo(tenantId, event.waybillNo);
    // Check the delivery policy before persisting anything so a rejected
    // delivery leaves no timeline entry behind.
    if (waybill && event.status === "DELIVERED") {
      await this.assertPodRequirement(tenantId, event.waybillNo);
    }

    const { rows } = await this.db.query<TrackingRow>(
      `insert into tracking.event
         (id, tenant_id, waybill_no, status, location, note, occurred_at, latitude, longitude)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
      [
        randomUUID(),
        tenantId,
        event.waybillNo,
        event.status,
        event.location,
        event.note,
        event.occurredAt,
        event.latitude ?? null,
        event.longitude ?? null,
      ],
    );
    const created = mapTrackingEvent(rows[0]!);

    if (event.status === "EXCEPTION") {
      await this.openException(tenantId, event.waybillNo, created.id, event.note ?? null);
    }
    if (event.status === "DELIVERED") {
      await this.resolveOpenExceptions(tenantId, event.waybillNo, "DELIVERED");
    }

    if (!waybill) return created;

    if (event.status === "DELIVERED") {
      await this.transport.updateStatus(tenantId, event.waybillNo, "DELIVERED");
      await this.events.publish(this.db, {
        name: "shipment.delivered",
        tenantId,
        payload: EventPayloads["shipment.delivered"].parse({
          waybillNo: event.waybillNo,
          orderId: waybill.orderId,
          customerId: waybill.customerId,
        }),
      });
    } else if (
      event.status === "PICKED_UP" ||
      event.status === "IN_TRANSIT" ||
      event.status === "OUT_FOR_DELIVERY" ||
      event.status === "EXCEPTION"
    ) {
      await this.transport.updateStatus(tenantId, event.waybillNo, event.status);
    }

    await this.events.publish(this.db, {
      name: "tracking.updated",
      tenantId,
      payload: EventPayloads["tracking.updated"].parse({
        waybillNo: event.waybillNo,
        status: event.status,
        occurredAt: created.occurredAt,
      }),
    });
    return created;
  }

  async listEvents(tenantId: string, waybillNo: string): Promise<TrackingEvent[]> {
    const { rows } = await this.db.query<TrackingRow>(
      `select * from tracking.event
        where tenant_id = $1 and waybill_no = $2
        order by occurred_at desc, created_at desc`,
      [tenantId, waybillNo],
    );
    return rows.map(mapTrackingEvent);
  }

  /**
   * Minimal ETA forecast. A delivered waybill uses the latest DELIVERED
   * timeline event, otherwise the transport estimate, otherwise unknown.
   */
  async getEta(tenantId: string, waybillNo: string): Promise<EtaForecast | null> {
    const waybill = await this.transport.getByWaybillNo(tenantId, waybillNo);
    if (!waybill) return null;

    if (waybill.status === "DELIVERED") {
      const { rows } = await this.db.query<{ occurred_at: Date | string }>(
        `select occurred_at from tracking.event
          where tenant_id = $1 and waybill_no = $2 and status = 'DELIVERED'
          order by occurred_at desc, created_at desc
          limit 1`,
        [tenantId, waybillNo],
      );
      if (rows[0]) return { waybillNo, eta: iso(rows[0].occurred_at), basis: "DELIVERED" };
    }

    if (waybill.estimatedDelivery) {
      return { waybillNo, eta: waybill.estimatedDelivery, basis: "ESTIMATE" };
    }
    return { waybillNo, eta: null, basis: "UNKNOWN" };
  }

  /**
   * SLA breach report. The transport estimate is a calendar date, so the
   * deadline is the end of that day in UTC; deliveries after it count as late.
   */
  async getSla(tenantId: string, waybillNo: string): Promise<SlaReport | null> {
    const waybill = await this.transport.getByWaybillNo(tenantId, waybillNo);
    if (!waybill) return null;

    const { rows } = await this.db.query<{ occurred_at: Date | string }>(
      `select occurred_at from tracking.event
        where tenant_id = $1 and waybill_no = $2 and status = 'DELIVERED'
        order by occurred_at desc, created_at desc
        limit 1`,
      [tenantId, waybillNo],
    );
    const deliveredAt = rows[0] ? iso(rows[0].occurred_at) : null;
    const deadline = expectedDeadlineMs(waybill.estimatedDelivery);

    if (deadline === null) {
      return { waybillNo, expectedDate: waybill.estimatedDelivery ?? null, deliveredAt, breached: false, hoursLate: null };
    }

    const effective = deliveredAt ? new Date(deliveredAt).getTime() : this.clock.now().getTime();
    const breached = effective > deadline;
    return {
      waybillNo,
      expectedDate: waybill.estimatedDelivery,
      deliveredAt,
      breached,
      hoursLate: breached ? roundHours(effective - deadline) : 0,
    };
  }

  /* -------------------------------------------------------- exception report */

  /**
   * Aggregates exceptions by reason, customer or carrier. Calendar dates are
   * Asia/Shanghai business days (inclusive), matching the reporting module.
   * Customer and carrier come from the transport waybill; exceptions whose
   * waybill cannot be resolved land in the `null` bucket. Rows sort by count
   * descending, then key ascending, with the null bucket last.
   */
  async exceptionReport(tenantId: string, query: ExceptionReportQuery): Promise<ExceptionReport> {
    const groupBy = query.groupBy ?? "reason";
    const { start, end } = exceptionReportRange(query);
    const params: unknown[] = [tenantId];
    let where = "tenant_id = $1";
    if (start) {
      params.push(start);
      where += ` and opened_at >= $${params.length}`;
    }
    if (end) {
      params.push(end);
      where += ` and opened_at < $${params.length}`;
    }

    const totals = await this.db.query<{ count: number }>(
      `select count(*)::int as count from tracking.exception where ${where}`,
      params,
    );
    const total = totals.rows[0]?.count ?? 0;

    let buckets: ExceptionReportBucket[];
    if (groupBy === "reason") {
      const { rows } = await this.db.query<{ key: string | null; count: number }>(
        `select reason as key, count(*)::int as count
           from tracking.exception
          where ${where}
          group by reason`,
        params,
      );
      buckets = rows.map((row) => ({ key: row.key, count: row.count }));
    } else {
      const { rows } = await this.db.query<{ waybill_no: string; count: number }>(
        `select waybill_no, count(*)::int as count
           from tracking.exception
          where ${where}
          group by waybill_no`,
        params,
      );
      const counts = new Map<string | null, number>();
      for (const row of rows) {
        const waybill = await this.transport.getByWaybillNo(tenantId, row.waybill_no);
        const key = groupBy === "customer" ? (waybill?.customerId ?? null) : (waybill?.carrierName ?? null);
        counts.set(key, (counts.get(key) ?? 0) + row.count);
      }
      buckets = [...counts.entries()].map(([key, count]) => ({ key, count }));
    }

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      groupBy,
      total,
      rows: sortReportBuckets(buckets),
    };
  }

  /* ----------------------------------------------------------------- claims */

  /**
   * Customer claim submission. The waybill goes through the transport port and
   * must belong to the caller customer; unknown, foreign-customer and
   * cross-tenant waybills all collapse into the same 404.
   */
  async createCustomerClaim(
    tenantId: string,
    customerId: string,
    submittedBy: string,
    input: CreateClaimInput,
  ): Promise<ClaimRecord> {
    const waybill = await this.transport.getByWaybillNo(tenantId, input.waybillNo);
    if (!waybill || waybill.customerId !== customerId) {
      throw new AppError("NOT_FOUND", "waybill not found");
    }

    const { rows } = await this.db.query<ClaimRow>(
      `insert into tracking.claim
         (id, tenant_id, waybill_no, customer_id, claim_type, description, amount, currency, status, submitted_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'OPEN', $9)
       returning *`,
      [
        randomUUID(),
        tenantId,
        input.waybillNo,
        customerId,
        input.type,
        input.description,
        input.amount ?? null,
        input.currency ?? null,
        submittedBy,
      ],
    );
    return mapClaim(rows[0]!);
  }

  async listCustomerClaims(tenantId: string, customerId: string): Promise<ClaimRecord[]> {
    const { rows } = await this.db.query<ClaimRow>(
      `select * from tracking.claim
        where tenant_id = $1 and customer_id = $2
        order by created_at desc, id desc`,
      [tenantId, customerId],
    );
    return rows.map(mapClaim);
  }

  /**
   * Customer reference check for safe duplicate-customer merges: true when any
   * claim of this tenant still points at the customer.
   */
  async hasCustomerReferences(tenantId: string, customerId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ present: boolean }>(
      `select exists (
         select 1 from tracking.claim where tenant_id = $1 and customer_id = $2
       ) as present`,
      [tenantId, customerId],
    );
    return rows[0]?.present === true;
  }

  async listClaims(tenantId: string, filter: ClaimListQuery = {}): Promise<ClaimRecord[]> {
    const params: unknown[] = [tenantId];
    let where = "tenant_id = $1";
    if (filter.status) {
      params.push(filter.status);
      where += ` and status = $${params.length}`;
    }
    if (filter.waybillNo) {
      params.push(filter.waybillNo);
      where += ` and waybill_no = $${params.length}`;
    }
    const { rows } = await this.db.query<ClaimRow>(
      `select * from tracking.claim
        where ${where}
        order by created_at desc, id desc
        limit 200`,
      params,
    );
    return rows.map(mapClaim);
  }

  async resolveClaim(
    tenantId: string,
    claimId: string,
    reviewedBy: string,
    input: ResolveClaimInput,
  ): Promise<ClaimRecord | null> {
    return withTransaction(this.db, async (client) => {
      const { rows } = await client.query<ClaimRow>(
        `select * from tracking.claim
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, claimId],
      );
      const current = rows[0];
      if (!current) return null;
      if (current.status !== "OPEN") throw new AppError("CONFLICT", "claim is already resolved");

      const updated = await client.query<ClaimRow>(
        `update tracking.claim
            set status = $3,
                reviewed_by = $4,
                review_note = $5,
                reviewed_at = now()
          where tenant_id = $1 and id = $2
          returning *`,
        [tenantId, claimId, input.status, reviewedBy, input.note ?? null],
      );
      return mapClaim(updated.rows[0]!);
    });
  }

  /* ----------------------------------------------------------- temperature */

  async getTemperaturePolicy(tenantId: string): Promise<TemperaturePolicy | null> {
    const { rows } = await this.db.query<TemperaturePolicyRow>(
      `select min_c, max_c from tracking.temperature_policy where tenant_id = $1`,
      [tenantId],
    );
    const row = rows[0];
    if (!row) return null;
    return { minC: Number(row.min_c), maxC: Number(row.max_c) };
  }

  async setTemperaturePolicy(tenantId: string, input: TemperaturePolicyInput): Promise<TemperaturePolicy> {
    const { rows } = await this.db.query<TemperaturePolicyRow>(
      `insert into tracking.temperature_policy (tenant_id, min_c, max_c, updated_at)
       values ($1, $2, $3, now())
       on conflict (tenant_id) do update
         set min_c = excluded.min_c,
             max_c = excluded.max_c,
             updated_at = now()
       returning min_c, max_c`,
      [tenantId, input.minC, input.maxC],
    );
    return { minC: Number(rows[0]!.min_c), maxC: Number(rows[0]!.max_c) };
  }

  async recordTemperatureReading(
    tenantId: string,
    waybillNo: string,
    input: CreateTemperatureReadingInput,
  ): Promise<TemperatureReadingRecord> {
    const waybill = await this.transport.getByWaybillNo(tenantId, waybillNo);
    if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");

    const { rows } = await this.db.query<TemperatureReadingRow>(
      `insert into tracking.temperature_reading
         (id, tenant_id, waybill_no, celsius, recorded_at, location)
       values ($1, $2, $3, $4, $5, $6)
       returning *`,
      [
        randomUUID(),
        tenantId,
        waybillNo,
        input.celsius,
        input.recordedAt ?? this.clock.now().toISOString(),
        input.location ?? null,
      ],
    );
    return mapTemperatureReading(rows[0]!);
  }

  async listTemperatureReadings(tenantId: string, waybillNo: string): Promise<TemperatureReadingRecord[]> {
    const { rows } = await this.db.query<TemperatureReadingRow>(
      `select * from tracking.temperature_reading
        where tenant_id = $1 and waybill_no = $2
        order by recorded_at desc, created_at desc`,
      [tenantId, waybillNo],
    );
    return rows.map(mapTemperatureReading);
  }

  /**
   * Readings outside the tenant policy. Without a policy there is nothing to
   * compare against, so the result is empty rather than an error.
   */
  async listTemperatureAlerts(
    tenantId: string,
    query: TemperatureAlertsQuery = {},
  ): Promise<TemperatureAlert[]> {
    const params: unknown[] = [tenantId];
    let filter = "";
    if (query.from) {
      params.push(query.from);
      filter += ` and r.recorded_at >= $${params.length}`;
    }
    if (query.to) {
      params.push(query.to);
      filter += ` and r.recorded_at <= $${params.length}`;
    }

    const { rows } = await this.db.query<TemperatureAlertRow>(
      `select r.id, r.waybill_no, r.celsius, r.recorded_at, r.location, r.created_at,
              p.min_c, p.max_c
         from tracking.temperature_reading r
         join tracking.temperature_policy p on p.tenant_id = r.tenant_id
        where r.tenant_id = $1
          and (r.celsius < p.min_c or r.celsius > p.max_c)${filter}
        order by r.recorded_at desc, r.id`,
      params,
    );

    return rows.map((row) => {
      const celsius = Number(row.celsius);
      return {
        id: row.id,
        waybillNo: row.waybill_no,
        celsius,
        recordedAt: iso(row.recorded_at),
        location: row.location,
        direction: celsius > Number(row.max_c) ? "HIGH" : "LOW",
        minC: Number(row.min_c),
        maxC: Number(row.max_c),
      };
    });
  }

  /* ------------------------------------------------------------------ alerts */

  /**
   * Stale and dwell alerts. The query reduces every waybill to its trailing
   * run of identical (status, location) events, so one row per waybill is
   * enough to evaluate both rules. Delivered waybills never alert.
   */
  async listAlerts(tenantId: string, query: AlertQuery): Promise<TrackingAlert[]> {
    const asOf = query.asOf ? new Date(query.asOf) : this.clock.now();
    const asOfMs = asOf.getTime();

    const { rows } = await this.db.query<TrailingRunRow>(
      `with ordered as (
         select waybill_no, status, location, occurred_at, created_at,
                lag(status) over w as prev_status,
                lag(location) over w as prev_location
           from tracking.event
          where tenant_id = $1
         window w as (partition by waybill_no order by occurred_at, created_at)
       ), runs as (
         select waybill_no, status, location, occurred_at,
                sum(
                  case
                    when prev_status is distinct from status
                      or prev_location is distinct from location
                    then 1 else 0
                  end
                ) over w as run_id
           from ordered
         window w as (partition by waybill_no order by occurred_at, created_at)
       ), bounds as (
         select waybill_no, status, location, run_id,
                min(occurred_at) as run_start,
                max(occurred_at) as run_end
           from runs
          group by waybill_no, status, location, run_id
       )
       select distinct on (waybill_no) waybill_no, status, location, run_start, run_end
         from bounds
        order by waybill_no, run_end desc`,
      [tenantId],
    );

    const alerts: TrackingAlert[] = [];
    for (const row of rows) {
      if (row.status === "DELIVERED") continue;
      const lastStatus = row.status;
      const lastLocation = row.location;
      const runStartMs = new Date(iso(row.run_start)).getTime();
      const runEndMs = new Date(iso(row.run_end)).getTime();
      const staleHours = (asOfMs - runEndMs) / 3_600_000;
      const dwellHours = (asOfMs - runStartMs) / 3_600_000;

      if (staleHours > query.staleHours) {
        alerts.push({
          waybillNo: row.waybill_no,
          kind: "STALE",
          lastStatus,
          lastLocation,
          since: iso(row.run_end),
          hours: Math.round(staleHours * 100) / 100,
        });
      }
      if (dwellHours > query.dwellHours) {
        alerts.push({
          waybillNo: row.waybill_no,
          kind: "DWELL",
          lastStatus,
          lastLocation,
          since: iso(row.run_start),
          hours: Math.round(dwellHours * 100) / 100,
        });
      }
    }

    return alerts.sort((a, b) => b.hours - a.hours || a.waybillNo.localeCompare(b.waybillNo));
  }

  /* ------------------------------------------------------ delivery attempts */

  async listDeliveryAttempts(tenantId: string, waybillNo: string): Promise<DeliveryAttemptRecord[]> {
    const { rows } = await this.db.query<DeliveryAttemptRow>(
      `select * from tracking.delivery_attempt
        where tenant_id = $1 and waybill_no = $2
        order by attempted_at desc, created_at desc`,
      [tenantId, waybillNo],
    );
    return rows.map(mapDeliveryAttempt);
  }

  /**
   * Records a last mile attempt. A DELIVERED attempt reuses appendEvent so the
   * delivery policy, timeline and shipment.delivered signal behave exactly like
   * a manual delivery event; the attempt row is only written if that succeeds.
   */
  async recordDeliveryAttempt(
    tenantId: string,
    waybillNo: string,
    input: CreateDeliveryAttemptInput,
  ): Promise<DeliveryAttemptRecord> {
    const waybill = await this.transport.getByWaybillNo(tenantId, waybillNo);
    if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");

    const attemptedAt = input.attemptedAt ?? this.clock.now().toISOString();
    if (input.outcome === "DELIVERED") {
      await this.appendEvent(tenantId, {
        waybillNo,
        status: "DELIVERED",
        location: null,
        note: input.note ?? input.reason ?? null,
        occurredAt: attemptedAt,
      });
    }

    const { rows } = await this.db.query<DeliveryAttemptRow>(
      `insert into tracking.delivery_attempt
         (id, tenant_id, waybill_no, attempted_at, outcome, reason, note)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning *`,
      [randomUUID(), tenantId, waybillNo, attemptedAt, input.outcome, input.reason ?? null, input.note ?? null],
    );
    return mapDeliveryAttempt(rows[0]!);
  }

  /* --------------------------------------------------------------- geofence */

  async createGeofence(tenantId: string, input: CreateGeofenceInput): Promise<GeofenceRecord> {
    const { rows } = await this.db.query<GeofenceRow>(
      `insert into tracking.geofence (id, tenant_id, name, latitude, longitude, radius_m)
       values ($1, $2, $3, $4, $5, $6)
       returning *`,
      [randomUUID(), tenantId, input.name, input.latitude, input.longitude, input.radiusM],
    );
    return mapGeofence(rows[0]!);
  }

  async listGeofences(tenantId: string): Promise<GeofenceRecord[]> {
    const { rows } = await this.db.query<GeofenceRow>(
      `select * from tracking.geofence
        where tenant_id = $1
        order by created_at desc`,
      [tenantId],
    );
    return rows.map(mapGeofence);
  }

  async deleteGeofence(tenantId: string, geofenceId: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from tracking.geofence where tenant_id = $1 and id = $2`,
      [tenantId, geofenceId],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Evaluates every fence of the tenant for a waybill position and records an
   * IN/OUT event only when the state differs from the last recorded one. A
   * waybill with no history counts as outside, so the first detection inside a
   * fence opens with IN.
   */
  async checkGeofences(tenantId: string, input: CheckGeofencesInput): Promise<GeofenceCheckResult> {
    const waybill = await this.transport.getByWaybillNo(tenantId, input.waybillNo);
    if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");

    const occurredAt = input.occurredAt ?? new Date().toISOString();
    const point = { latitude: input.latitude, longitude: input.longitude };

    return withTransaction(this.db, async (client) => {
      const fences = await client.query<GeofenceRow>(
        `select * from tracking.geofence
          where tenant_id = $1
          order by created_at asc`,
        [tenantId],
      );
      const states = await client.query<GeofenceEventRow>(
        `select distinct on (geofence_id) geofence_id, direction
           from tracking.geofence_event
          where tenant_id = $1 and waybill_no = $2 and occurred_at <= $3
          order by geofence_id, occurred_at desc, created_at desc`,
        [tenantId, input.waybillNo, occurredAt],
      );
      const previousInside = new Map<string, boolean>(
        states.rows.map((row) => [row.geofence_id, row.direction === "IN"]),
      );

      const matches: GeofenceMatch[] = [];
      for (const fence of fences.rows) {
        const inside =
          distanceMeters(point, { latitude: fence.latitude, longitude: fence.longitude }) <= fence.radius_m;
        const previous = previousInside.get(fence.id);
        let direction: GeofenceDirection | null = null;
        if (inside && previous !== true) direction = "IN";
        else if (!inside && previous === true) direction = "OUT";

        if (direction) {
          await client.query(
            `insert into tracking.geofence_event
               (id, tenant_id, geofence_id, waybill_no, direction, occurred_at)
             values ($1, $2, $3, $4, $5, $6)`,
            [randomUUID(), tenantId, fence.id, input.waybillNo, direction, occurredAt],
          );
        }
        matches.push({ geofenceId: fence.id, name: fence.name, inside, direction });
      }

      return { waybillNo: input.waybillNo, occurredAt, fences: matches };
    });
  }

  /* -------------------------------------------------------------------- POD */

  async recordPod(tenantId: string, waybillNo: string, input: CreatePodInput): Promise<PodRecord> {
    const waybill = await this.transport.getByWaybillNo(tenantId, waybillNo);
    if (!waybill) throw new AppError("NOT_FOUND", "waybill not found");

    const { rows } = await this.db.query<PodRow>(
      `insert into tracking.pod
         (id, tenant_id, waybill_no, file_id, kind, note, received_by, captured_at, uploaded_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning *`,
      [
        randomUUID(),
        tenantId,
        waybillNo,
        input.fileId,
        input.kind,
        input.note ?? null,
        input.receivedBy ?? null,
        input.capturedAt ?? null,
        input.uploadedBy ?? null,
      ],
    );
    return mapPod(rows[0]!);
  }

  async getPod(tenantId: string, waybillNo: string, fileId: string): Promise<PodRecord | null> {
    const { rows } = await this.db.query<PodRow>(
      `select * from tracking.pod
        where tenant_id = $1 and waybill_no = $2 and file_id = $3`,
      [tenantId, waybillNo, fileId],
    );
    return rows[0] ? mapPod(rows[0]) : null;
  }

  async listPods(tenantId: string, waybillNo: string): Promise<PodRecord[]> {
    const { rows } = await this.db.query<PodRow>(
      `select * from tracking.pod
        where tenant_id = $1 and waybill_no = $2
        order by created_at desc`,
      [tenantId, waybillNo],
    );
    return rows.map(mapPod);
  }

  async hasPod(tenantId: string, waybillNo: string): Promise<boolean> {
    const { rows } = await this.db.query<{ present: boolean }>(
      `select exists (
         select 1 from tracking.pod where tenant_id = $1 and waybill_no = $2
       ) as present`,
      [tenantId, waybillNo],
    );
    return rows[0]?.present === true;
  }

  async getPodPolicy(tenantId: string): Promise<PodPolicy> {
    const { rows } = await this.db.query<{ require_pod_on_delivery: boolean }>(
      `select require_pod_on_delivery from tracking.pod_policy where tenant_id = $1`,
      [tenantId],
    );
    return { requirePodOnDelivery: rows[0]?.require_pod_on_delivery === true };
  }

  async setPodPolicy(tenantId: string, requirePodOnDelivery: boolean): Promise<PodPolicy> {
    const { rows } = await this.db.query<{ require_pod_on_delivery: boolean }>(
      `insert into tracking.pod_policy (tenant_id, require_pod_on_delivery, updated_at)
       values ($1, $2, now())
       on conflict (tenant_id) do update
         set require_pod_on_delivery = excluded.require_pod_on_delivery,
             updated_at = now()
       returning require_pod_on_delivery`,
      [tenantId, requirePodOnDelivery],
    );
    return { requirePodOnDelivery: rows[0]?.require_pod_on_delivery === true };
  }

  private async assertPodRequirement(tenantId: string, waybillNo: string): Promise<void> {
    const policy = await this.getPodPolicy(tenantId);
    if (!policy.requirePodOnDelivery) return;
    if (await this.hasPod(tenantId, waybillNo)) return;
    throw new AppError("UNPROCESSABLE", "proof of delivery is required before delivery");
  }

  /* -------------------------------------------------------------- exception */

  private async openException(
    tenantId: string,
    waybillNo: string,
    eventId: string,
    note: string | null,
  ): Promise<void> {
    await this.db.query(
      `insert into tracking.exception (id, tenant_id, waybill_no, event_id, reason, note)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (tenant_id, waybill_no) where status in ('OPEN', 'IN_PROGRESS') do nothing`,
      [randomUUID(), tenantId, waybillNo, eventId, "DELIVERY_EXCEPTION", note?.slice(0, 500) ?? null],
    );
  }

  private async resolveOpenExceptions(tenantId: string, waybillNo: string, resolution: string): Promise<void> {
    await this.db.query(
      `update tracking.exception
          set status = 'RESOLVED', resolution = $3, resolved_at = now(), updated_at = now()
        where tenant_id = $1 and waybill_no = $2 and status in ('OPEN', 'IN_PROGRESS')`,
      [tenantId, waybillNo, resolution],
    );
  }

  async listExceptions(tenantId: string, filter: ListExceptionsFilter = {}): Promise<TrackingExceptionRecord[]> {
    const params: unknown[] = [tenantId];
    let where = "tenant_id = $1";
    if (filter.status) {
      params.push(filter.status);
      where += ` and status = $${params.length}`;
    }
    if (filter.waybillNo) {
      params.push(filter.waybillNo);
      where += ` and waybill_no = $${params.length}`;
    }
    params.push(filter.limit ?? 50);
    const { rows } = await this.db.query<ExceptionRow>(
      `select * from tracking.exception
        where ${where}
        order by opened_at desc
        limit $${params.length}`,
      params,
    );
    return rows.map(mapException);
  }

  async getException(
    tenantId: string,
    exceptionId: string,
  ): Promise<{ exception: TrackingExceptionRecord; actions: ExceptionActionRecord[] } | null> {
    const { rows } = await this.db.query<ExceptionRow>(
      `select * from tracking.exception where tenant_id = $1 and id = $2`,
      [tenantId, exceptionId],
    );
    const row = rows[0];
    if (!row) return null;
    const actions = await this.db.query<ExceptionActionRow>(
      `select * from tracking.exception_action
        where tenant_id = $1 and exception_id = $2
        order by created_at asc`,
      [tenantId, exceptionId],
    );
    return { exception: mapException(row), actions: actions.rows.map(mapExceptionAction) };
  }

  /**
   * Compensation claim lifecycle on an exception: NONE -> OPEN, then
   * OPEN -> APPROVED or REJECTED. Terminal claims cannot be reopened.
   */
  async updateClaim(
    tenantId: string,
    exceptionId: string,
    input: UpdateClaimInput,
  ): Promise<{ exception: TrackingExceptionRecord; previous: ClaimStatus } | null> {
    return withTransaction(this.db, async (client) => {
      const { rows } = await client.query<ExceptionRow>(
        `select * from tracking.exception
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, exceptionId],
      );
      const current = rows[0];
      if (!current) return null;

      const previous = (current.claim_status ?? "NONE") as ClaimStatus;
      const allowed =
        previous === "NONE"
          ? input.status === "OPEN"
          : previous === "OPEN" && (input.status === "APPROVED" || input.status === "REJECTED");
      if (!allowed) {
        throw new AppError("CONFLICT", `claim cannot move from ${previous} to ${input.status}`);
      }

      const updated = await client.query<ExceptionRow>(
        `update tracking.exception
            set claim_status = $3,
                claim_note = coalesce($4, claim_note),
                claim_updated_at = now(),
                updated_at = now()
          where tenant_id = $1 and id = $2
          returning *`,
        [tenantId, exceptionId, input.status, input.note ?? null],
      );
      return { exception: mapException(updated.rows[0]!), previous };
    });
  }

  async recordExceptionAction(
    tenantId: string,
    exceptionId: string,
    input: { action: ExceptionAction; note?: string | undefined; actorUserId?: string | undefined },
  ): Promise<{ exception: TrackingExceptionRecord; action: ExceptionActionRecord }> {
    return withTransaction(this.db, async (client) => {
      const { rows } = await client.query<ExceptionRow>(
        `select * from tracking.exception
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, exceptionId],
      );
      const current = rows[0];
      if (!current) throw new AppError("NOT_FOUND", "exception not found");
      if (current.status === "RESOLVED") throw new AppError("CONFLICT", "exception is already resolved");

      const transition = transitionFor(current.status as ExceptionStatus, input.action);
      const resolution = transition.resolution ?? current.resolution;

      const actionInsert = await client.query<ExceptionActionRow>(
        `insert into tracking.exception_action (id, tenant_id, exception_id, action, note, actor_user_id)
         values ($1, $2, $3, $4, $5, $6)
         returning *`,
        [randomUUID(), tenantId, exceptionId, input.action, input.note ?? null, input.actorUserId ?? null],
      );
      const updated = await client.query<ExceptionRow>(
        `update tracking.exception
            set status = $3,
                resolution = $4,
                resolved_at = case when $5 then now() else resolved_at end,
                updated_at = now()
          where tenant_id = $1 and id = $2
          returning *`,
        [tenantId, exceptionId, transition.status, resolution, transition.resolved],
      );
      return {
        exception: mapException(updated.rows[0]!),
        action: mapExceptionAction(actionInsert.rows[0]!),
      };
    });
  }
}
