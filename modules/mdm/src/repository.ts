import type { Db } from "@logistics/contracts";
import type { Carrier, Customer, Item, Warehouse } from "@logistics/contracts";

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export function mapCustomer(row: Record<string, unknown>): Customer {
  return {
    id: String(row["id"]),
    code: String(row["code"]),
    name: String(row["name"]),
    contactName: row["contact_name"] == null ? null : String(row["contact_name"]),
    contactPhone: row["contact_phone"] == null ? null : String(row["contact_phone"]),
    email: row["email"] == null ? null : String(row["email"]),
    city: row["city"] == null ? null : String(row["city"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapWarehouse(row: Record<string, unknown>): Warehouse {
  return {
    id: String(row["id"]),
    code: String(row["code"]),
    name: String(row["name"]),
    city: String(row["city"]),
    address: row["address"] == null ? null : String(row["address"]),
    active: Boolean(row["active"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapCarrier(row: Record<string, unknown>): Carrier {
  return {
    id: String(row["id"]),
    code: String(row["code"]),
    name: String(row["name"]),
    serviceLevel: String(row["service_level"]),
    active: Boolean(row["active"]),
  };
}

export function mapItem(row: Record<string, unknown>): Item {
  return {
    id: String(row["id"]),
    sku: String(row["sku"]),
    name: String(row["name"]),
    unit: String(row["unit"]),
    weightKg: Number(row["weight_kg"] ?? 0),
    volumeM3: Number(row["volume_m3"] ?? 0),
    batchTracked: Boolean(row["batch_tracked"]),
    expiryTracked: Boolean(row["expiry_tracked"]),
  };
}

export class MdmRepository {
  constructor(private readonly db: Db) {}

  async getCustomer(tenantId: string, id: string): Promise<Customer | null> {
    const { rows } = await this.db.query(
      `select * from mdm.customer where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapCustomer(rows[0]) : null;
  }

  async getWarehouse(tenantId: string, id: string): Promise<Warehouse | null> {
    const { rows } = await this.db.query(
      `select * from mdm.warehouse where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapWarehouse(rows[0]) : null;
  }

  async getDefaultCarrier(tenantId: string): Promise<Carrier | null> {
    const { rows } = await this.db.query(
      `select * from mdm.carrier where tenant_id = $1 and active = true order by created_at asc limit 1`,
      [tenantId],
    );
    return rows[0] ? mapCarrier(rows[0]) : null;
  }

  async getItem(tenantId: string, id: string): Promise<Item | null> {
    const { rows } = await this.db.query(`select * from mdm.item where tenant_id = $1 and id = $2`, [
      tenantId,
      id,
    ]);
    return rows[0] ? mapItem(rows[0]) : null;
  }

  async names(
    table: "customer" | "warehouse" | "item",
    tenantId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const column = table === "item" ? "name" : "name";
    const { rows } = await this.db.query(
      `select id, ${column} as name from mdm.${table} where tenant_id = $1 and id = any($2::uuid[])`,
      [tenantId, ids],
    );
    return new Map(rows.map((row) => [String(row["id"]), String(row["name"])]));
  }
}
