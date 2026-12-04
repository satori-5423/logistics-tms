import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";

/**
 * Warehouse labor shifts and worked-hour aggregation. Open shifts have no
 * ended_at and are excluded from labor-hours totals.
 */

const IsoTimestampSchema = z.string().datetime({ offset: true });

export const LaborRoleSchema = z.enum(["RECEIVER", "PICKER", "PACKER", "SUPERVISOR", "OTHER"]);
export type LaborRole = z.infer<typeof LaborRoleSchema>;

export const CreateLaborShiftInputSchema = z
  .object({
    warehouseId: z.string().uuid(),
    workerName: z.string().trim().min(1).max(120),
    role: LaborRoleSchema.optional(),
    startedAt: IsoTimestampSchema,
    endedAt: IsoTimestampSchema.optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine(
    (value) =>
      value.endedAt === undefined ||
      new Date(value.endedAt).getTime() > new Date(value.startedAt).getTime(),
    { message: "endedAt must be after startedAt", path: ["endedAt"] },
  );
export type CreateLaborShiftInput = z.infer<typeof CreateLaborShiftInputSchema>;

export const UpdateLaborShiftInputSchema = z
  .object({
    endedAt: IsoTimestampSchema.nullish(),
    role: LaborRoleSchema.optional(),
    note: z.string().trim().max(500).nullish(),
  })
  .refine(
    (value) => value.endedAt !== undefined || value.role !== undefined || value.note !== undefined,
    { message: "at least one field is required" },
  );
export type UpdateLaborShiftInput = z.infer<typeof UpdateLaborShiftInputSchema>;

export const ListLaborShiftsQuerySchema = z
  .object({
    warehouseId: z.string().uuid().optional(),
    from: IsoTimestampSchema.optional(),
    to: IsoTimestampSchema.optional(),
  })
  .refine(
    (value) =>
      !value.from || !value.to || new Date(value.from).getTime() < new Date(value.to).getTime(),
    { message: "from must be before to", path: ["to"] },
  );
export type ListLaborShiftsQuery = z.infer<typeof ListLaborShiftsQuerySchema>;

export const LaborHoursQuerySchema = z
  .object({
    warehouseId: z.string().uuid().optional(),
    from: IsoTimestampSchema,
    to: IsoTimestampSchema,
    groupBy: z.enum(["worker", "role"]),
  })
  .refine((value) => new Date(value.from).getTime() < new Date(value.to).getTime(), {
    message: "from must be before to",
    path: ["to"],
  });
export type LaborHoursQuery = z.infer<typeof LaborHoursQuerySchema>;

export interface LaborShift {
  id: string;
  warehouseId: string;
  workerName: string;
  role: LaborRole;
  startedAt: string;
  endedAt: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface LaborHoursRow {
  key: string;
  seconds: number;
  hours: number;
}

interface LaborShiftRow {
  id: string;
  warehouse_id: string;
  worker_name: string;
  role: LaborRole;
  started_at: Date | string;
  ended_at: Date | string | null;
  note: string | null;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapShift(row: LaborShiftRow): LaborShift {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    workerName: row.worker_name,
    role: row.role,
    startedAt: toIso(row.started_at),
    endedAt: row.ended_at === null ? null : toIso(row.ended_at),
    note: row.note,
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

async function hasOverlap(
  db: Db,
  tenantId: string,
  workerName: string,
  startedAt: string,
  endedAt: string | null,
  excludeId?: string,
): Promise<boolean> {
  const { rows } = await db.query(
    `select 1 from inbound.labor_shift
      where tenant_id = $1 and worker_name = $2
        and ($5::uuid is null or id <> $5)
        and started_at < coalesce($4::timestamptz, 'infinity'::timestamptz)
        and coalesce(ended_at, 'infinity'::timestamptz) > $3::timestamptz
      limit 1`,
    [tenantId, workerName, startedAt, endedAt, excludeId ?? null],
  );
  return rows.length > 0;
}

export class LaborShiftService {
  constructor(private readonly db: Db) {}

  async list(tenantId: string, query: ListLaborShiftsQuery): Promise<LaborShift[]> {
    const { rows } = await this.db.query<LaborShiftRow>(
      `select * from inbound.labor_shift
        where tenant_id = $1
          and ($2::uuid is null or warehouse_id = $2)
          and ($3::timestamptz is null or started_at < $3)
          and ($4::timestamptz is null or ended_at is null or ended_at > $4)
        order by started_at desc, id asc`,
      [tenantId, query.warehouseId ?? null, query.to ?? null, query.from ?? null],
    );
    return rows.map(mapShift);
  }

  async create(
    tenantId: string,
    createdBy: string,
    input: CreateLaborShiftInput,
  ): Promise<LaborShift> {
    return withTransaction(this.db, async (client) => {
      await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `${tenantId}:labor:${input.workerName}`,
      ]);
      if (
        await hasOverlap(
          client,
          tenantId,
          input.workerName,
          input.startedAt,
          input.endedAt ?? null,
        )
      ) {
        throw new AppError("CONFLICT", "worker already has an overlapping shift", {
          workerName: input.workerName,
        });
      }
      const { rows } = await client.query<LaborShiftRow>(
        `insert into inbound.labor_shift
           (id, tenant_id, warehouse_id, worker_name, role, started_at, ended_at, note, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         returning *`,
        [
          randomUUID(),
          tenantId,
          input.warehouseId,
          input.workerName,
          input.role ?? "OTHER",
          input.startedAt,
          input.endedAt ?? null,
          input.note ?? null,
          createdBy,
        ],
      );
      return mapShift(rows[0]!);
    });
  }

  async update(
    tenantId: string,
    id: string,
    input: UpdateLaborShiftInput,
  ): Promise<LaborShift> {
    return withTransaction(this.db, async (client) => {
      const { rows } = await client.query<LaborShiftRow>(
        `select * from inbound.labor_shift where tenant_id = $1 and id = $2 for update`,
        [tenantId, id],
      );
      const current = rows[0];
      if (!current) throw new AppError("NOT_FOUND", "labor shift not found");

      await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `${tenantId}:labor:${current.worker_name}`,
      ]);

      const endedAt = input.endedAt !== undefined ? input.endedAt : current.ended_at;
      const endedValue = endedAt === null ? null : toIso(endedAt);
      if (endedValue !== null && new Date(endedValue).getTime() <= new Date(current.started_at).getTime()) {
        throw new AppError("VALIDATION_FAILED", "endedAt must be after startedAt");
      }
      if (
        await hasOverlap(
          client,
          tenantId,
          current.worker_name,
          toIso(current.started_at),
          endedValue,
          id,
        )
      ) {
        throw new AppError("CONFLICT", "worker already has an overlapping shift", {
          workerName: current.worker_name,
        });
      }

      const { rows: updated } = await client.query<LaborShiftRow>(
        `update inbound.labor_shift
            set ended_at = case when $3::boolean then $4 else ended_at end,
                role = coalesce($5, role),
                note = case when $6::boolean then $7 else note end,
                updated_at = now()
          where tenant_id = $1 and id = $2
          returning *`,
        [
          tenantId,
          id,
          input.endedAt !== undefined,
          input.endedAt ?? null,
          input.role ?? null,
          input.note !== undefined,
          input.note ?? null,
        ],
      );
      return mapShift(updated[0]!);
    });
  }

  async delete(tenantId: string, id: string): Promise<void> {
    const result = await this.db.query(
      `delete from inbound.labor_shift where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    if (result.rowCount === 0) throw new AppError("NOT_FOUND", "labor shift not found");
  }

  async hours(tenantId: string, query: LaborHoursQuery): Promise<LaborHoursRow[]> {
    const column = query.groupBy === "worker" ? "worker_name" : "role";
    const { rows } = await this.db.query<{ key: string; seconds: number | string }>(
      `select ${column} as key,
              sum(extract(epoch from (ended_at - started_at)))::bigint as seconds
         from inbound.labor_shift
        where tenant_id = $1
          and ended_at is not null
          and started_at >= $2::timestamptz
          and started_at <= $3::timestamptz
          and ($4::uuid is null or warehouse_id = $4)
        group by ${column}
        order by seconds desc, key asc`,
      [tenantId, query.from, query.to, query.warehouseId ?? null],
    );
    return rows.map((row) => {
      const seconds = Number(row.seconds);
      return {
        key: row.key,
        seconds,
        hours: Math.round((seconds / 3600) * 100) / 100,
      };
    });
  }
}
