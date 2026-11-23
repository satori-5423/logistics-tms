import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { toIso } from "./dates.ts";

/**
 * Per-item recommended zones and capacity-aware putaway suggestions.
 * Suggestions prefer locations in the item's zone, then remaining capacity
 * (finite locations before unlimited ones), then location code.
 */

export const PutItemZoneInputSchema = z.object({
  itemId: z.string().uuid(),
  zone: z.string().trim().min(1).max(64),
});
export type PutItemZoneInput = z.infer<typeof PutItemZoneInputSchema>;

export const ListItemZonesQuerySchema = z.object({
  itemId: z.string().uuid().optional(),
});
export type ListItemZonesQuery = z.infer<typeof ListItemZonesQuerySchema>;

export const DeleteItemZoneQuerySchema = z.object({
  itemId: z.string().uuid(),
});
export type DeleteItemZoneQuery = z.infer<typeof DeleteItemZoneQuerySchema>;

export const PutawaySuggestionsQuerySchema = z.object({
  warehouseId: z.string().uuid(),
  itemId: z.string().uuid(),
  /** Kept as a string so the parsed input/output types match for parseQuery. */
  quantity: z.string().regex(/^[1-9]\d*$/),
});
export type PutawaySuggestionsQuery = z.infer<typeof PutawaySuggestionsQuerySchema>;

export interface ItemZoneRule {
  itemId: string;
  itemName: string;
  zone: string;
  updatedAt: string;
}

export interface PutawaySuggestion {
  locationId: string;
  code: string;
  name: string;
  zone: string;
  capacity: number | null;
  currentUnits: number;
  remainingCapacity: number | null;
  zoneMatch: boolean;
  score: number;
}

interface ItemZoneRow {
  item_id: string;
  zone: string;
  updated_at: Date | string;
}

interface SuggestionRow {
  id: string;
  code: string;
  name: string;
  zone: string;
  capacity: number | null;
  current_units: number | string;
}

function mapRule(row: ItemZoneRow, itemName: string): ItemZoneRule {
  return {
    itemId: row.item_id,
    itemName,
    zone: row.zone,
    updatedAt: toIso(row.updated_at),
  };
}

export class PutawayService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async listZones(tenantId: string, query: ListItemZonesQuery): Promise<ItemZoneRule[]> {
    const { rows } = await this.db.query<ItemZoneRow>(
      `select item_id, zone, updated_at
         from inbound.item_zone_rule
        where tenant_id = $1
          and ($2::uuid is null or item_id = $2)
        order by item_id asc
        limit 1000`,
      [tenantId, query.itemId ?? null],
    );
    return this.mapRules(tenantId, rows);
  }

  async putZone(tenantId: string, input: PutItemZoneInput): Promise<ItemZoneRule> {
    const { rows } = await this.db.query<ItemZoneRow>(
      `insert into inbound.item_zone_rule (tenant_id, item_id, zone, updated_at)
       values ($1, $2, $3, now())
       on conflict (tenant_id, item_id)
       do update set zone = excluded.zone, updated_at = now()
       returning item_id, zone, updated_at`,
      [tenantId, input.itemId, input.zone],
    );
    const names = await this.itemNames(tenantId, [input.itemId]);
    return mapRule(rows[0]!, names.get(input.itemId) ?? input.itemId);
  }

  async deleteZone(tenantId: string, itemId: string): Promise<void> {
    const result = await this.db.query(
      `delete from inbound.item_zone_rule where tenant_id = $1 and item_id = $2`,
      [tenantId, itemId],
    );
    if (result.rowCount === 0) throw new AppError("NOT_FOUND", "item zone rule not found");
  }

  async suggestions(
    tenantId: string,
    warehouseId: string,
    itemId: string,
    quantity: number,
  ): Promise<PutawaySuggestion[]> {
    const { rows: ruleRows } = await this.db.query<{ zone: string }>(
      `select zone from inbound.item_zone_rule where tenant_id = $1 and item_id = $2`,
      [tenantId, itemId],
    );
    const ruleZone = ruleRows[0]?.zone ?? null;

    const { rows } = await this.db.query<SuggestionRow>(
      `select l.id, l.code, l.name, l.zone, l.capacity,
              coalesce(sum(s.qty_on_hand), 0)::int as current_units
         from inbound.location l
         left join inbound.stock s
           on s.tenant_id = l.tenant_id
          and s.warehouse_id = l.warehouse_id
          and s.location_id = l.id
        where l.tenant_id = $1 and l.warehouse_id = $2 and l.active = true
        group by l.id
        order by l.code asc`,
      [tenantId, warehouseId],
    );

    return rows
      .map((row) => {
        const capacity = row.capacity === null ? null : Number(row.capacity);
        const currentUnits = Number(row.current_units);
        const remainingCapacity = capacity === null ? null : capacity - currentUnits;
        const zoneMatch = ruleZone !== null && row.zone === ruleZone;
        return {
          locationId: row.id,
          code: row.code,
          name: row.name,
          zone: row.zone,
          capacity,
          currentUnits,
          remainingCapacity,
          zoneMatch,
        };
      })
      .filter(
        (suggestion) =>
          suggestion.remainingCapacity === null || suggestion.remainingCapacity >= quantity,
      )
      .map((suggestion) => ({
        ...suggestion,
        score:
          (suggestion.zoneMatch ? 1_000_000 : 0) +
          (suggestion.remainingCapacity === null
            ? 0
            : Math.min(suggestion.remainingCapacity, 999_000)),
      }))
      .sort(
        (a, b) =>
          Number(b.zoneMatch) - Number(a.zoneMatch) ||
          Number(a.capacity === null) - Number(b.capacity === null) ||
          (b.remainingCapacity ?? 0) - (a.remainingCapacity ?? 0) ||
          (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
      );
  }

  private async mapRules(tenantId: string, rows: ItemZoneRow[]): Promise<ItemZoneRule[]> {
    const names =
      rows.length > 0
        ? await this.itemNames(tenantId, [...new Set(rows.map((row) => row.item_id))])
        : new Map<string, string>();
    return rows.map((row) => mapRule(row, names.get(row.item_id) ?? row.item_id));
  }
}
