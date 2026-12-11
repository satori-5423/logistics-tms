import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";

/**
 * Inbound serial number registry. Phase 1 records serials received against a
 * stock row and exposes read endpoints; outbound/return linkage comes later.
 */

export const SerialNoSchema = z.string().trim().min(1).max(120);
export const SerialStatusSchema = z.enum(["IN_STOCK", "VOID"]);
export type SerialStatus = z.infer<typeof SerialStatusSchema>;

export const CreateSerialsInputSchema = z.object({
  stockId: z.string().uuid(),
  serials: z.array(SerialNoSchema).min(1).max(200),
});
export type CreateSerialsInput = z.infer<typeof CreateSerialsInputSchema>;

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

function duplicateSerials(serials: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const serial of serials) {
    if (seen.has(serial)) duplicates.add(serial);
    seen.add(serial);
  }
  return [...duplicates].sort();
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
