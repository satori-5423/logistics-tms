import { randomUUID } from "node:crypto";
import type { Db, EventBus, TrackingEvent, TrackingPort, TransportPort } from "@logistics/contracts";
import { AppError, EventPayloads } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import type { ClaimStatus, ExceptionAction, ExceptionStatus, PodKind, UpdateClaimInput } from "./schemas.ts";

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
