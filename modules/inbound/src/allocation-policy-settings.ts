import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { ALLOCATION_STRATEGIES, DEFAULT_ALLOCATION_STRATEGY, type AllocationStrategy } from "./allocation-policy.ts";
import { toIso } from "./dates.ts";

/**
 * Stored allocation strategy configuration.
 *
 * A row with `warehouse_id = null` is the tenant default; a row with a warehouse
 * id overrides it for that warehouse. The effective strategy is resolved as
 * warehouse row -> tenant default -> FEFO.
 */

export const AllocationStrategySchema = z.enum(ALLOCATION_STRATEGIES);

export const AllocationPolicyQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
});
export type AllocationPolicyQuery = z.infer<typeof AllocationPolicyQuerySchema>;

export const PutAllocationPolicyInputSchema = z.object({
  /** Omit or send null to configure the tenant default. */
  warehouseId: z.string().uuid().nullish(),
  strategy: AllocationStrategySchema,
});
export type PutAllocationPolicyInput = z.infer<typeof PutAllocationPolicyInputSchema>;

export type AllocationPolicySource = "WAREHOUSE" | "TENANT" | "DEFAULT";

export interface AllocationPolicyView {
  /** The requested scope: a warehouse id, or null for the tenant default. */
  warehouseId: string | null;
  strategy: AllocationStrategy;
  source: AllocationPolicySource;
  updatedAt: string | null;
}

interface AllocationPolicyRow {
  warehouse_id: string | null;
  strategy: AllocationStrategy;
  updated_at: Date | string;
}

export class AllocationPolicyService {
  constructor(private readonly db: Db) {}

  /** Resolve the effective strategy for a warehouse, falling back to the tenant default. */
  async resolve(tenantId: string, warehouseId?: string): Promise<AllocationPolicyView> {
    if (warehouseId) {
      const specific = await this.find(tenantId, warehouseId);
      if (specific) return this.mapView(specific, "WAREHOUSE");
      const fallback = await this.findDefault(tenantId);
      if (fallback) {
        return {
          warehouseId,
          strategy: fallback.strategy,
          source: "TENANT",
          updatedAt: toIso(fallback.updated_at),
        };
      }
      return { warehouseId, strategy: DEFAULT_ALLOCATION_STRATEGY, source: "DEFAULT", updatedAt: null };
    }

    const fallback = await this.findDefault(tenantId);
    if (fallback) return this.mapView(fallback, "TENANT");
    return { warehouseId: null, strategy: DEFAULT_ALLOCATION_STRATEGY, source: "DEFAULT", updatedAt: null };
  }

  /** Upsert a warehouse override or the tenant default and return the result. */
  async set(tenantId: string, input: PutAllocationPolicyInput): Promise<AllocationPolicyView> {
    const warehouseId = input.warehouseId ?? null;
    const conflict = warehouseId
      ? "on conflict (tenant_id, warehouse_id) where warehouse_id is not null"
      : "on conflict (tenant_id) where warehouse_id is null";
    await this.db.query(
      `insert into inbound.allocation_policy (id, tenant_id, warehouse_id, strategy, updated_at)
       values ($1, $2, $3, $4, now())
       ${conflict}
       do update set strategy = excluded.strategy, updated_at = now()`,
      [randomUUID(), tenantId, warehouseId, input.strategy],
    );
    return this.resolve(tenantId, warehouseId ?? undefined);
  }

  private async find(tenantId: string, warehouseId: string): Promise<AllocationPolicyRow | null> {
    const { rows } = await this.db.query<AllocationPolicyRow>(
      `select warehouse_id, strategy, updated_at
         from inbound.allocation_policy
        where tenant_id = $1 and warehouse_id = $2`,
      [tenantId, warehouseId],
    );
    return rows[0] ?? null;
  }

  private async findDefault(tenantId: string): Promise<AllocationPolicyRow | null> {
    const { rows } = await this.db.query<AllocationPolicyRow>(
      `select warehouse_id, strategy, updated_at
         from inbound.allocation_policy
        where tenant_id = $1 and warehouse_id is null`,
      [tenantId],
    );
    return rows[0] ?? null;
  }

  private mapView(row: AllocationPolicyRow, source: AllocationPolicySource): AllocationPolicyView {
    return {
      warehouseId: row.warehouse_id,
      strategy: row.strategy,
      source,
      updatedAt: toIso(row.updated_at),
    };
  }
}
