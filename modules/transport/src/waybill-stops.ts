import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError, TimestampSchema } from "@logistics/contracts";

/**
 * Multi-stop delivery. Stops are transport-owned and ordered by `sequence`;
 * status moves forward only: PLANNED -> ARRIVED -> DEPARTED.
 */
export const STOP_STATUSES = ["PLANNED", "ARRIVED", "DEPARTED"] as const;
export type StopStatus = (typeof STOP_STATUSES)[number];

export interface WaybillStop {
  id: string;
  waybillNo: string;
  sequence: number;
  city: string;
  address: string | null;
  plannedAt: string | null;
  status: StopStatus;
  createdAt: string;
}

const StopInputSchema = z.object({
  sequence: z.number().int().nonnegative().optional(),
  city: z.string().trim().min(1).max(120),
  address: z.string().trim().max(300).nullish(),
  plannedAt: TimestampSchema.nullish(),
});

export const CreateWaybillStopsInputSchema = z.union([
  StopInputSchema,
  z.object({ stops: z.array(StopInputSchema).min(1).max(50) }),
]);
export type CreateWaybillStopsInput = z.infer<typeof CreateWaybillStopsInputSchema>;
export type WaybillStopInput = z.infer<typeof StopInputSchema>;

export const UpdateStopStatusInputSchema = z.object({ status: z.enum(STOP_STATUSES) });
export type UpdateStopStatusInput = z.infer<typeof UpdateStopStatusInputSchema>;

/** A stop may only move to the next state; DEPARTED is terminal. */
const ALLOWED_TRANSITIONS: Record<StopStatus, readonly StopStatus[]> = {
  PLANNED: ["ARRIVED"],
  ARRIVED: ["DEPARTED"],
  DEPARTED: [],
};

export function canTransition(current: StopStatus, next: StopStatus): boolean {
  return ALLOWED_TRANSITIONS[current].includes(next);
}

interface StopRow {
  id: string;
  waybill_no: string;
  sequence: number;
  city: string;
  address: string | null;
  planned_at: Date | string | null;
  status: StopStatus;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

export function mapStop(row: StopRow): WaybillStop {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    sequence: Number(row.sequence),
    city: row.city,
    address: row.address,
    plannedAt: isoOrNull(row.planned_at),
    status: row.status,
    createdAt: iso(row.created_at),
  };
}

const STOP_COLUMNS = `id, waybill_no, sequence, city, address, planned_at, status, created_at`;

export class WaybillStopService {
  constructor(private readonly db: Db) {}

  async list(tenantId: string, waybillNo: string): Promise<WaybillStop[]> {
    const { rows } = await this.db.query<StopRow>(
      `select ${STOP_COLUMNS}
         from transport.waybill_stop
        where tenant_id = $1 and waybill_no = $2
        order by sequence asc`,
      [tenantId, waybillNo],
    );
    return rows.map(mapStop);
  }

  /**
   * Creates one stop or a batch. Missing sequences continue after the highest
   * existing (or requested) sequence so a batch keeps the caller's order.
   */
  async create(
    tenantId: string,
    waybillNo: string,
    input: CreateWaybillStopsInput,
  ): Promise<{ batch: boolean; items: WaybillStop[] }> {
    const batch = "stops" in input;
    const inputs = batch ? input.stops : [input];

    const { rows: maxRows } = await this.db.query<{ last: number | null }>(
      `select max(sequence)::int as last from transport.waybill_stop where tenant_id = $1 and waybill_no = $2`,
      [tenantId, waybillNo],
    );
    const explicit = inputs.map((item) => item.sequence).filter((value): value is number => value !== undefined);
    const used = new Set(explicit);
    let next = (maxRows[0]?.last ?? -1) + 1;
    const prepared = inputs.map((item) => {
      if (item.sequence !== undefined) return { ...item, sequence: item.sequence };
      // Auto sequences continue after the highest existing one and skip the
      // sequences the caller pinned in this batch, so the batch keeps its order.
      while (used.has(next)) next += 1;
      const sequence = next;
      used.add(sequence);
      next += 1;
      return { ...item, sequence };
    });

    const values: unknown[] = [];
    const placeholders = prepared.map((item, index) => {
      const base = index * 8;
      values.push(
        randomUUID(),
        tenantId,
        waybillNo,
        item.sequence,
        item.city,
        item.address ? item.address : null,
        item.plannedAt ?? null,
        "PLANNED",
      );
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`;
    });

    try {
      const { rows } = await this.db.query<StopRow>(
        `insert into transport.waybill_stop (id, tenant_id, waybill_no, sequence, city, address, planned_at, status)
         values ${placeholders.join(", ")}
         returning ${STOP_COLUMNS}`,
        values,
      );
      return {
        batch,
        items: rows.map(mapStop).sort((a, b) => a.sequence - b.sequence),
      };
    } catch (error) {
      if (typeof error === "object" && error !== null && (error as { code?: string }).code === "23505") {
        throw new AppError("CONFLICT", "sequence already used for this waybill");
      }
      throw error;
    }
  }

  async updateStatus(tenantId: string, waybillNo: string, stopId: string, status: StopStatus): Promise<WaybillStop> {
    const { rows } = await this.db.query<StopRow>(
      `select ${STOP_COLUMNS}
         from transport.waybill_stop
        where tenant_id = $1 and waybill_no = $2 and id = $3`,
      [tenantId, waybillNo, stopId],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "stop not found");
    if (!canTransition(row.status, status)) {
      throw new AppError("UNPROCESSABLE", `cannot move stop from ${row.status} to ${status}`);
    }

    // Compare-and-set keeps two concurrent transitions from both winning.
    const { rows: updated } = await this.db.query<StopRow>(
      `update transport.waybill_stop
          set status = $4
        where tenant_id = $1 and waybill_no = $2 and id = $3 and status = $5
        returning ${STOP_COLUMNS}`,
      [tenantId, waybillNo, stopId, status, row.status],
    );
    if (!updated[0]) throw new AppError("CONFLICT", "stop status changed concurrently");
    return mapStop(updated[0]);
  }

  async remove(tenantId: string, waybillNo: string, stopId: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from transport.waybill_stop where tenant_id = $1 and waybill_no = $2 and id = $3`,
      [tenantId, waybillNo, stopId],
    );
    return Boolean(rowCount);
  }
}
