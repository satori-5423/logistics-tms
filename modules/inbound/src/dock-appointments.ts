import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";

/**
 * Dock appointments are a module-local resource: they do not appear in
 * `contracts/`, because no other module consumes them today. When another
 * module needs them, the port and DTOs move to contracts through the normal
 * contract process.
 */

export const DockAppointmentStatusSchema = z.enum(["BOOKED", "CANCELLED"]);
export type DockAppointmentStatus = z.infer<typeof DockAppointmentStatusSchema>;

const IsoTimestampSchema = z.string().datetime({ offset: true });

export const CreateDockAppointmentInputSchema = z
  .object({
    warehouseId: z.string().uuid(),
    dockCode: z.string().trim().min(1).max(64),
    startsAt: IsoTimestampSchema,
    endsAt: IsoTimestampSchema,
    carrierName: z.string().trim().min(1).max(200).optional(),
    waybillNo: z.string().trim().min(1).max(64).optional(),
    customerId: z.string().uuid().optional(),
  })
  .refine((value) => new Date(value.startsAt).getTime() < new Date(value.endsAt).getTime(), {
    message: "startsAt must be before endsAt",
    path: ["endsAt"],
  });

export type CreateDockAppointmentInput = z.infer<typeof CreateDockAppointmentInputSchema>;

export const ListDockAppointmentsQuerySchema = z
  .object({
    warehouseId: z.string().uuid().optional(),
    customerId: z.string().uuid().optional(),
    from: IsoTimestampSchema.optional(),
    to: IsoTimestampSchema.optional(),
  })
  .refine(
    (value) =>
      !value.from || !value.to || new Date(value.from).getTime() < new Date(value.to).getTime(),
    { message: "from must be before to", path: ["to"] },
  );

export type ListDockAppointmentsQuery = z.infer<typeof ListDockAppointmentsQuerySchema>;

export interface DockAppointment {
  id: string;
  warehouseId: string;
  dockCode: string;
  startsAt: string;
  endsAt: string;
  carrierName: string | null;
  waybillNo: string | null;
  customerId: string | null;
  status: DockAppointmentStatus;
  createdAt: string;
}

interface DockAppointmentRow {
  id: string;
  warehouse_id: string;
  dock_code: string;
  starts_at: Date | string;
  ends_at: Date | string;
  carrier_name: string | null;
  waybill_no: string | null;
  customer_id: string | null;
  status: DockAppointmentStatus;
  created_at: Date | string;
}

function mapRow(row: DockAppointmentRow): DockAppointment {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    dockCode: row.dock_code,
    startsAt: toIso(row.starts_at),
    endsAt: toIso(row.ends_at),
    carrierName: row.carrier_name,
    waybillNo: row.waybill_no,
    customerId: row.customer_id,
    status: row.status,
    createdAt: toIso(row.created_at),
  };
}

export class DockAppointmentService {
  constructor(private readonly db: Db) {}

  /** List appointments, optionally limited to a warehouse and a time window. */
  async list(tenantId: string, query: ListDockAppointmentsQuery): Promise<DockAppointment[]> {
    const { rows } = await this.db.query<DockAppointmentRow>(
      `select * from inbound.dock_appointment
        where tenant_id = $1
          and ($2::uuid is null or warehouse_id = $2)
          and ($3::uuid is null or customer_id = $3)
          and ($4::timestamptz is null or ends_at > $4)
          and ($5::timestamptz is null or starts_at < $5)
        order by starts_at asc, dock_code asc, id asc
        limit 500`,
      [
        tenantId,
        query.warehouseId ?? null,
        query.customerId ?? null,
        query.from ?? null,
        query.to ?? null,
      ],
    );
    return rows.map(mapRow);
  }

  /**
   * Book a dock slot. The advisory lock serialises bookings for the same
   * tenant/warehouse/dock, so the overlap check and the insert cannot race.
   * Cancelled appointments do not block a slot.
   */
  async create(tenantId: string, input: CreateDockAppointmentInput): Promise<DockAppointment> {
    return withTransaction(this.db, async (client) => {
      await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `${tenantId}:${input.warehouseId}:${input.dockCode}`,
      ]);
      const conflict = await client.query(
        `select 1 from inbound.dock_appointment
          where tenant_id = $1 and warehouse_id = $2 and dock_code = $3
            and status = 'BOOKED'
            and starts_at < $5 and ends_at > $4
          limit 1`,
        [tenantId, input.warehouseId, input.dockCode, input.startsAt, input.endsAt],
      );
      if (conflict.rows.length > 0) {
        throw new AppError("CONFLICT", "dock is already booked for this time range", {
          reason: "dock_overlap",
          dockCode: input.dockCode,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
        });
      }
      const { rows } = await client.query<DockAppointmentRow>(
        `insert into inbound.dock_appointment
           (id, tenant_id, warehouse_id, dock_code, starts_at, ends_at, carrier_name, waybill_no, customer_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         returning *`,
        [
          randomUUID(),
          tenantId,
          input.warehouseId,
          input.dockCode,
          input.startsAt,
          input.endsAt,
          input.carrierName ?? null,
          input.waybillNo ?? null,
          input.customerId ?? null,
        ],
      );
      return mapRow(rows[0]!);
    });
  }

  /** Cancel a customer's BOOKED appointment; repeat cancellation is a conflict. */
  async cancelForCustomer(
    tenantId: string,
    customerId: string,
    id: string,
  ): Promise<DockAppointment> {
    const { rows } = await this.db.query<DockAppointmentRow>(
      `update inbound.dock_appointment set status = 'CANCELLED'
        where tenant_id = $1 and customer_id = $2 and id = $3 and status = 'BOOKED'
        returning *`,
      [tenantId, customerId, id],
    );
    const row = rows[0];
    if (row) return mapRow(row);

    const existing = await this.db.query<{ status: DockAppointmentStatus }>(
      `select status from inbound.dock_appointment
        where tenant_id = $1 and customer_id = $2 and id = $3`,
      [tenantId, customerId, id],
    );
    if (!existing.rows[0]) throw new AppError("NOT_FOUND", "dock appointment not found");
    throw new AppError("CONFLICT", "only a booked appointment can be cancelled");
  }

  /** Cancel an appointment. Cancelling twice is idempotent. */
  async cancel(tenantId: string, id: string): Promise<DockAppointment> {
    const { rows } = await this.db.query<DockAppointmentRow>(
      `update inbound.dock_appointment set status = 'CANCELLED'
        where tenant_id = $1 and id = $2
        returning *`,
      [tenantId, id],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "dock appointment not found");
    return mapRow(row);
  }
}
