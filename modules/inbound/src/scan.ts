import { z } from "zod";
import type { Db, MdmPort } from "@logistics/contracts";

/**
 * Mobile scan resolution: one code can match an item SKU, a location code or an
 * ASN number. Matching is trim/case-insensitive for locations and ASNs; the MDM
 * SKU port is exact, so items are tried verbatim first and then lower-case as an
 * explicit fallback. Results are ordered item -> location -> ASN.
 */

export const ScanQuerySchema = z.object({
  code: z.string().trim().min(1).max(120),
  warehouseId: z.string().uuid().optional(),
});
export type ScanQuery = z.infer<typeof ScanQuerySchema>;

export type ScanMatchKind = "item" | "location" | "asn";

export interface ScanMatch {
  kind: ScanMatchKind;
  id: string;
  code: string;
  label: string;
  warehouseId?: string;
}

export interface ScanResult {
  query: string;
  matches: ScanMatch[];
}

const MAX_PER_KIND = 5;
const MAX_TOTAL = 15;

interface LocationMatchRow {
  id: string;
  code: string;
  name: string;
  warehouse_id: string;
}

interface AsnMatchRow {
  id: string;
  asn_no: string;
  warehouse_id: string;
}

export class ScanService {
  constructor(
    private readonly db: Db,
    private readonly mdm: MdmPort,
  ) {}

  async scan(tenantId: string, query: ScanQuery): Promise<ScanResult> {
    const [items, locations, asns] = await Promise.all([
      this.itemMatches(tenantId, query.code),
      this.locationMatches(tenantId, query.code, query.warehouseId),
      this.asnMatches(tenantId, query.code, query.warehouseId),
    ]);
    return {
      query: query.code,
      matches: [...items, ...locations, ...asns].slice(0, MAX_TOTAL),
    };
  }

  private async itemMatches(tenantId: string, code: string): Promise<ScanMatch[]> {
    const candidates = [code];
    const lower = code.toLowerCase();
    if (lower !== code) candidates.push(lower);

    const matches: ScanMatch[] = [];
    const seen = new Set<string>();
    for (const sku of candidates) {
      if (matches.length >= MAX_PER_KIND) break;
      const item = await this.mdm.getItemBySku(tenantId, sku);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      matches.push({
        kind: "item",
        id: item.id,
        code: item.sku,
        label: item.name,
      });
    }
    return matches;
  }

  private async locationMatches(
    tenantId: string,
    code: string,
    warehouseId?: string,
  ): Promise<ScanMatch[]> {
    const { rows } = await this.db.query<LocationMatchRow>(
      `select id, code, name, warehouse_id
         from inbound.location
        where tenant_id = $1
          and ($2::uuid is null or warehouse_id = $2)
          and lower(code) = lower($3)
        order by code asc, id asc
        limit $4`,
      [tenantId, warehouseId ?? null, code, MAX_PER_KIND],
    );
    return rows.map((row) => ({
      kind: "location" as const,
      id: row.id,
      code: row.code,
      label: row.name,
      warehouseId: row.warehouse_id,
    }));
  }

  private async asnMatches(
    tenantId: string,
    code: string,
    warehouseId?: string,
  ): Promise<ScanMatch[]> {
    const { rows } = await this.db.query<AsnMatchRow>(
      `select id, asn_no, warehouse_id
         from inbound.asn
        where tenant_id = $1
          and ($2::uuid is null or warehouse_id = $2)
          and lower(asn_no) = lower($3)
        order by asn_no asc, id asc
        limit $4`,
      [tenantId, warehouseId ?? null, code, MAX_PER_KIND],
    );
    return rows.map((row) => ({
      kind: "asn" as const,
      id: row.id,
      code: row.asn_no,
      label: row.asn_no,
      warehouseId: row.warehouse_id,
    }));
  }
}
