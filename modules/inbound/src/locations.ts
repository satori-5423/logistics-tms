import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import { toIso } from "./dates.ts";

/**
 * Warehouse locations and manual stock putaway. Stock has one optional
 * location_id; assignment validates the tenant, warehouse and active flag.
 */

export const CreateLocationInputSchema = z.object({
  warehouseId: z.string().uuid(),
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  zone: z.string().trim().max(64).optional(),
  capacity: z.number().int().min(0).nullish(),
});
export type CreateLocationInput = z.infer<typeof CreateLocationInputSchema>;

export const UpdateLocationInputSchema = z
  .object({
    code: z.string().trim().min(1).max(64).optional(),
    name: z.string().trim().min(1).max(200).optional(),
    zone: z.string().trim().max(64).optional(),
    capacity: z.number().int().min(0).nullish(),
    active: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.code !== undefined ||
      value.name !== undefined ||
      value.zone !== undefined ||
      value.active !== undefined ||
      value.capacity !== undefined,
    { message: "at least one field is required" },
  );
export type UpdateLocationInput = z.infer<typeof UpdateLocationInputSchema>;

export const ListLocationsQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
});
export type ListLocationsQuery = z.infer<typeof ListLocationsQuerySchema>;

export const AssignStockLocationInputSchema = z.object({
  locationId: z.string().uuid().nullable(),
});
export type AssignStockLocationInput = z.infer<typeof AssignStockLocationInputSchema>;

export const StockListQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  locationId: z.string().uuid().optional(),
});
export type StockListQuery = z.infer<typeof StockListQuerySchema>;

export interface Location {
  id: string;
  warehouseId: string;
  code: string;
  name: string;
  zone: string;
  capacity: number | null;
  active: boolean;
  createdAt: string;
}

export interface StockLocationResult {
  stockId: string;
  locationId: string | null;
}

interface LocationRow {
  id: string;
  warehouse_id: string;
  code: string;
  name: string;
  zone: string;
  capacity: number | null;
  active: boolean;
  created_at: Date | string;
}

function mapLocation(row: LocationRow): Location {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    code: row.code,
    name: row.name,
    zone: row.zone,
    capacity: row.capacity === null ? null : Number(row.capacity),
    active: row.active,
    createdAt: toIso(row.created_at),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

export class LocationService {
  constructor(private readonly db: Db) {}

  async list(tenantId: string, query: ListLocationsQuery): Promise<Location[]> {
    const { rows } = await this.db.query<LocationRow>(
      `select * from inbound.location
        where tenant_id = $1
          and ($2::uuid is null or warehouse_id = $2)
        order by warehouse_id asc, code asc
        limit 1000`,
      [tenantId, query.warehouseId ?? null],
    );
    return rows.map(mapLocation);
  }

  async create(tenantId: string, input: CreateLocationInput): Promise<Location> {
    try {
      const { rows } = await this.db.query<LocationRow>(
        `insert into inbound.location (id, tenant_id, warehouse_id, code, name, zone, capacity)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning *`,
        [
          randomUUID(),
          tenantId,
          input.warehouseId,
          input.code,
          input.name,
          input.zone ?? "",
          input.capacity ?? null,
        ],
      );
      return mapLocation(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a location with this code already exists", {
          warehouseId: input.warehouseId,
          code: input.code,
        });
      }
      throw error;
    }
  }

  async update(tenantId: string, id: string, input: UpdateLocationInput): Promise<Location> {
    try {
      const { rows } = await this.db.query<LocationRow>(
        `update inbound.location
            set code = coalesce($3, code),
                name = coalesce($4, name),
                active = coalesce($5, active),
                zone = coalesce($6, zone),
                capacity = case when $7::boolean then $8 else capacity end
          where tenant_id = $1 and id = $2
          returning *`,
        [
          tenantId,
          id,
          input.code ?? null,
          input.name ?? null,
          input.active ?? null,
          input.zone ?? null,
          input.capacity !== undefined,
          input.capacity ?? null,
        ],
      );
      const row = rows[0];
      if (!row) throw new AppError("NOT_FOUND", "location not found");
      return mapLocation(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a location with this code already exists");
      }
      throw error;
    }
  }

  /** Put a stock row into a location, or clear it with locationId = null. */
  async assignStock(
    tenantId: string,
    stockId: string,
    input: AssignStockLocationInput,
  ): Promise<StockLocationResult> {
    await withTransaction(this.db, async (client) => {
      const { rows: stockRows } = await client.query<{ id: string; warehouse_id: string }>(
        `select id, warehouse_id
           from inbound.stock
          where tenant_id = $1 and id = $2
          for update`,
        [tenantId, stockId],
      );
      const stock = stockRows[0];
      if (!stock) throw new AppError("NOT_FOUND", "stock not found");

      if (input.locationId) {
        const { rows: locationRows } = await client.query<{
          warehouse_id: string;
          active: boolean;
        }>(
          `select warehouse_id, active
             from inbound.location
            where tenant_id = $1 and id = $2`,
          [tenantId, input.locationId],
        );
        const location = locationRows[0];
        if (!location) throw new AppError("NOT_FOUND", "location not found");
        if (!location.active) throw new AppError("UNPROCESSABLE", "location is archived");
        if (location.warehouse_id !== stock.warehouse_id) {
          throw new AppError("UNPROCESSABLE", "location belongs to a different warehouse", {
            stockWarehouseId: stock.warehouse_id,
            locationWarehouseId: location.warehouse_id,
          });
        }
      }

      await client.query(
        `update inbound.stock set location_id = $3 where tenant_id = $1 and id = $2`,
        [tenantId, stockId, input.locationId],
      );
    });
    return { stockId, locationId: input.locationId };
  }
}
