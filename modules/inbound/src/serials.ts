import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";

/**
 * Inbound serial number registry and lifecycle. Serials are received against a
 * stock row, can move IN_STOCK -> OUTBOUND -> RETURNED, and every transition is
 * recorded in `inbound.serial_number_event`.
 */

export const SerialNoSchema = z.string().trim().min(1).max(120);
export const SerialStatusSchema = z.enum(["IN_STOCK", "OUTBOUND", "RETURNED", "VOID"]);
export type SerialStatus = z.infer<typeof SerialStatusSchema>;
export const SerialReferenceSchema = z.string().trim().max(120);

function uniqueSerials(serials: string[]): boolean {
  return new Set(serials).size === serials.length;
}

export const CreateSerialsInputSchema = z.object({
  stockId: z.string().uuid(),
  serials: z.array(SerialNoSchema).min(1).max(200),
});
export type CreateSerialsInput = z.infer<typeof CreateSerialsInputSchema>;

export const OutboundSerialsInputSchema = z
  .object({
    stockId: z.string().uuid(),
    serials: z.array(SerialNoSchema).min(1).max(200),
    reference: SerialReferenceSchema.optional(),
  })
  .strict()
  .refine((value) => uniqueSerials(value.serials), {
    message: "serial numbers must be unique within a request",
    path: ["serials"],
  });
export type OutboundSerialsInput = z.infer<typeof OutboundSerialsInputSchema>;

export const ReturnSerialsInputSchema = z
  .object({
    serials: z.array(SerialNoSchema).min(1).max(200),
    reference: SerialReferenceSchema.optional(),
  })
  .strict()
  .refine((value) => uniqueSerials(value.serials), {
    message: "serial numbers must be unique within a request",
    path: ["serials"],
  });
export type ReturnSerialsInput = z.infer<typeof ReturnSerialsInputSchema>;

export const ListSerialsQuerySchema = z.object({
  serialNo: SerialNoSchema.optional(),
  stockId: z.string().uuid().optional(),
  itemId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  status: SerialStatusSchema.optional(),
});
export type ListSerialsQuery = z.infer<typeof ListSerialsQuerySchema>;

export interface SerialNumber {
  id: string;
  stockId: string;
  warehouseId: string;
  itemId: string;
  serialNo: string;
  status: SerialStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SerialHistoryEvent {
  id: string;
  status: SerialStatus;
  reference: string | null;
  occurredAt: string;
}

export interface SerialHistory {
  serial: SerialNumber;
  events: SerialHistoryEvent[];
}

interface SerialRow {
  id: string;
  stock_id: string;
  warehouse_id: string;
  item_id: string;
  serial_no: string;
  status: SerialStatus;
  created_at: Date | string;
  updated_at: Date | string;
}

interface SerialEventRow {
  id: string;
  status: SerialStatus;
  reference: string | null;
  occurred_at: Date | string;
}

const LIST_LIMIT = 200;

function mapSerial(row: SerialRow): SerialNumber {
  return {
    id: row.id,
    stockId: row.stock_id,
    warehouseId: row.warehouse_id,
    itemId: row.item_id,
    serialNo: row.serial_no,
    status: row.status,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapEvent(row: SerialEventRow): SerialHistoryEvent {
  return {
    id: row.id,
    status: row.status,
    reference: row.reference,
    occurredAt: toIso(row.occurred_at),
  };
}

function duplicateSerials(serials: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const serial of serials) {
    if (seen.has(serial)) duplicates.add(serial);
    seen.add(serial);
  }
  return [...duplicates].sort();
}

async function insertEvents(
  client: Db,
  tenantId: string,
  serialIds: string[],
  status: SerialStatus,
  reference: string | null,
): Promise<void> {
  if (serialIds.length === 0) return;
  const eventIds = serialIds.map(() => randomUUID());
  await client.query(
    `insert into inbound.serial_number_event
       (id, tenant_id, serial_id, status, reference)
     select t.id, $1, t.serial_id, $4, $5
       from unnest($2::uuid[], $3::uuid[]) as t(id, serial_id)`,
    [tenantId, eventIds, serialIds, status, reference],
  );
}

export class SerialService {
  constructor(private readonly db: Db) {}

  async receive(tenantId: string, input: CreateSerialsInput): Promise<SerialNumber[]> {
    try {
      return await withTransaction(this.db, async (client) => {
        const { rows: stockRows } = await client.query<{
          id: string;
          warehouse_id: string;
          item_id: string;
        }>(
          `select id, warehouse_id, item_id
             from inbound.stock
            where tenant_id = $1 and id = $2
            for update`,
          [tenantId, input.stockId],
        );
        const stock = stockRows[0];
        if (!stock) throw new AppError("NOT_FOUND", "stock not found", { stockId: input.stockId });

        await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `${tenantId}:serial_number`,
        ]);

        const duplicates = duplicateSerials(input.serials);
        const { rows: existing } = await client.query<{ serial_no: string }>(
          `select serial_no
             from inbound.serial_number
            where tenant_id = $1 and serial_no = any($2::text[])
            order by serial_no asc`,
          [tenantId, input.serials],
        );
        const conflicts = [...new Set([...duplicates, ...existing.map((row) => row.serial_no)])].sort();
        if (conflicts.length > 0) {
          throw new AppError("CONFLICT", "serial numbers already exist", { serials: conflicts });
        }

        const ids = input.serials.map(() => randomUUID());
        const { rows: inserted } = await client.query<SerialRow>(
          `insert into inbound.serial_number
             (id, tenant_id, stock_id, warehouse_id, item_id, serial_no)
           select t.id, $1, $2, $3, $4, t.serial_no
             from unnest($5::uuid[], $6::text[]) as t(id, serial_no)
           returning *`,
          [
            tenantId,
            stock.id,
            stock.warehouse_id,
            stock.item_id,
            ids,
            input.serials,
          ],
        );
        await insertEvents(
          client,
          tenantId,
          inserted.map((row) => row.id),
          "IN_STOCK",
          null,
        );
        const bySerial = new Map(inserted.map((row) => [row.serial_no, row]));
        return input.serials.map((serial) => mapSerial(bySerial.get(serial)!));
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        const { rows } = await this.db.query<{ serial_no: string }>(
          `select serial_no
             from inbound.serial_number
            where tenant_id = $1 and serial_no = any($2::text[])
            order by serial_no asc`,
          [tenantId, input.serials],
        );
        const conflicts = [
          ...new Set([...duplicateSerials(input.serials), ...rows.map((row) => row.serial_no)]),
        ].sort();
        throw new AppError("CONFLICT", "serial numbers already exist", { serials: conflicts });
      }
      throw error;
    }
  }

  async outbound(tenantId: string, input: OutboundSerialsInput): Promise<SerialNumber[]> {
    return withTransaction(this.db, async (client) => {
      const { rows } = await client.query<SerialRow>(
        `select *
           from inbound.serial_number
          where tenant_id = $1
            and stock_id = $2
            and serial_no = any($3::text[])
          order by serial_no asc, id asc
          for update`,
        [tenantId, input.stockId, input.serials],
      );
      const bySerial = new Map(rows.map((row) => [row.serial_no, row]));
      const missing = input.serials.filter((serial) => !bySerial.has(serial)).sort();
      if (missing.length > 0) {
        throw new AppError("NOT_FOUND", "serial numbers not found", { serials: missing });
      }
      const invalid = rows
        .filter((row) => row.status !== "IN_STOCK")
        .map((row) => row.serial_no)
        .sort();
      if (invalid.length > 0) {
        throw new AppError("CONFLICT", "serial numbers are not in stock", { serials: invalid });
      }

      const { rows: updated } = await client.query<SerialRow>(
        `update inbound.serial_number
            set status = 'OUTBOUND', updated_at = now()
          where tenant_id = $1
            and stock_id = $2
            and serial_no = any($3::text[])
          returning *`,
        [tenantId, input.stockId, input.serials],
      );
      const updatedBySerial = new Map(updated.map((row) => [row.serial_no, row]));
      await insertEvents(
        client,
        tenantId,
        updated.map((row) => row.id),
        "OUTBOUND",
        input.reference ?? null,
      );
      return input.serials.map((serial) => mapSerial(updatedBySerial.get(serial)!));
    });
  }

  async returnSerials(tenantId: string, input: ReturnSerialsInput): Promise<SerialNumber[]> {
    return withTransaction(this.db, async (client) => {
      const { rows } = await client.query<SerialRow>(
        `select *
           from inbound.serial_number
          where tenant_id = $1
            and serial_no = any($2::text[])
          order by serial_no asc, id asc
          for update`,
        [tenantId, input.serials],
      );
      const bySerial = new Map(rows.map((row) => [row.serial_no, row]));
      const missing = input.serials.filter((serial) => !bySerial.has(serial)).sort();
      if (missing.length > 0) {
        throw new AppError("NOT_FOUND", "serial numbers not found", { serials: missing });
      }
      const invalid = rows
        .filter((row) => row.status !== "OUTBOUND")
        .map((row) => row.serial_no)
        .sort();
      if (invalid.length > 0) {
        throw new AppError("CONFLICT", "serial numbers are not outbound", { serials: invalid });
      }

      const { rows: updated } = await client.query<SerialRow>(
        `update inbound.serial_number
            set status = 'RETURNED', updated_at = now()
          where tenant_id = $1
            and serial_no = any($2::text[])
          returning *`,
        [tenantId, input.serials],
      );
      const updatedBySerial = new Map(updated.map((row) => [row.serial_no, row]));
      await insertEvents(
        client,
        tenantId,
        updated.map((row) => row.id),
        "RETURNED",
        input.reference ?? null,
      );
      return input.serials.map((serial) => mapSerial(updatedBySerial.get(serial)!));
    });
  }

  async history(tenantId: string, serialNo: string): Promise<SerialHistory | null> {
    const { rows: serialRows } = await this.db.query<SerialRow>(
      `select *
         from inbound.serial_number
        where tenant_id = $1 and serial_no = $2`,
      [tenantId, serialNo],
    );
    const row = serialRows[0];
    if (!row) return null;
    const { rows: eventRows } = await this.db.query<SerialEventRow>(
      `select id, status, reference, occurred_at
         from inbound.serial_number_event
        where tenant_id = $1 and serial_id = $2
        order by occurred_at asc, id asc`,
      [tenantId, row.id],
    );
    return {
      serial: mapSerial(row),
      events: eventRows.map(mapEvent),
    };
  }

  async list(tenantId: string, query: ListSerialsQuery): Promise<SerialNumber[]> {
    const { rows } = await this.db.query<SerialRow>(
      `select *
         from inbound.serial_number
        where tenant_id = $1
          and ($2::text is null or serial_no = $2)
          and ($3::uuid is null or stock_id = $3)
          and ($4::uuid is null or item_id = $4)
          and ($5::uuid is null or warehouse_id = $5)
          and ($6::text is null or status = $6)
        order by serial_no asc, id asc
        limit $7`,
      [
        tenantId,
        query.serialNo ?? null,
        query.stockId ?? null,
        query.itemId ?? null,
        query.warehouseId ?? null,
        query.status ?? null,
        LIST_LIMIT,
      ],
    );
    return rows.map(mapSerial);
  }

  async getBySerial(tenantId: string, serialNo: string): Promise<SerialNumber | null> {
    const { rows } = await this.db.query<SerialRow>(
      `select *
         from inbound.serial_number
        where tenant_id = $1 and serial_no = $2`,
      [tenantId, serialNo],
    );
    return rows[0] ? mapSerial(rows[0]) : null;
  }
}
