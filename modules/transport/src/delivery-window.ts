import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { TimestampSchema } from "@logistics/contracts";

/**
 * Delivery windows are transport-owned scheduling promises for a waybill. They
 * are deliberately module local: no contract DTO or port is involved, and the
 * route layer validates that the waybill exists in the caller's tenant.
 */
export interface DeliveryWindow {
  id: string;
  waybillNo: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  createdAt: string;
}

export const CreateDeliveryWindowInputSchema = z
  .object({
    startsAt: TimestampSchema,
    endsAt: TimestampSchema,
    note: z.string().trim().max(500).nullish(),
  })
  .refine((value) => Date.parse(value.startsAt) < Date.parse(value.endsAt), {
    message: "startsAt must be before endsAt",
    path: ["endsAt"],
  });
export type CreateDeliveryWindowInput = z.infer<typeof CreateDeliveryWindowInputSchema>;

interface DeliveryWindowRow {
  id: string;
  waybill_no: string;
  starts_at: Date | string;
  ends_at: Date | string;
  note: string | null;
  created_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapDeliveryWindow(row: DeliveryWindowRow): DeliveryWindow {
  return {
    id: row.id,
    waybillNo: row.waybill_no,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    note: row.note,
    createdAt: iso(row.created_at),
  };
}

export class DeliveryWindowService {
  constructor(private readonly db: Db) {}

  async list(tenantId: string, waybillNo: string): Promise<DeliveryWindow[]> {
    const { rows } = await this.db.query<DeliveryWindowRow>(
      `select id, waybill_no, starts_at, ends_at, note, created_at
         from transport.delivery_window
        where tenant_id = $1 and waybill_no = $2
        order by starts_at asc, created_at asc`,
      [tenantId, waybillNo],
    );
    return rows.map(mapDeliveryWindow);
  }

  async create(tenantId: string, waybillNo: string, input: CreateDeliveryWindowInput): Promise<DeliveryWindow> {
    const { rows } = await this.db.query<DeliveryWindowRow>(
      `insert into transport.delivery_window (id, tenant_id, waybill_no, starts_at, ends_at, note)
       values ($1, $2, $3, $4, $5, $6)
       returning id, waybill_no, starts_at, ends_at, note, created_at`,
      [randomUUID(), tenantId, waybillNo, input.startsAt, input.endsAt, input.note ?? null],
    );
    return mapDeliveryWindow(rows[0]!);
  }

  async remove(tenantId: string, waybillNo: string, id: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from transport.delivery_window
        where tenant_id = $1 and waybill_no = $2 and id = $3`,
      [tenantId, waybillNo, id],
    );
    return Boolean(rowCount);
  }
}
