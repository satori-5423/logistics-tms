import type { Db } from "@logistics/contracts";
import type {
  Carrier,
  CarrierRateQuery,
  CarrierRateQuote,
  Customer,
  Item,
  Warehouse,
} from "@logistics/contracts";
import type {
  UpdateCarrierInput,
  UpdateCustomerInput,
  UpdateItemInput,
  UpdateWarehouseInput,
} from "./schemas.ts";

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

type MdmTable = "customer" | "warehouse" | "carrier" | "item";

const CUSTOMER_COLUMNS: Record<string, string> = {
  code: "code",
  name: "name",
  contactName: "contact_name",
  contactPhone: "contact_phone",
  email: "email",
  city: "city",
};

const WAREHOUSE_COLUMNS: Record<string, string> = {
  code: "code",
  name: "name",
  city: "city",
  address: "address",
};

const CARRIER_COLUMNS: Record<string, string> = {
  code: "code",
  name: "name",
  serviceLevel: "service_level",
};

const ITEM_COLUMNS: Record<string, string> = {
  sku: "sku",
  name: "name",
  unit: "unit",
  weightKg: "weight_kg",
  volumeM3: "volume_m3",
  batchTracked: "batch_tracked",
  expiryTracked: "expiry_tracked",
};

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

  async getCarrier(tenantId: string, id: string): Promise<Carrier | null> {
    const { rows } = await this.db.query(
      `select * from mdm.carrier where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapCarrier(rows[0]) : null;
  }

  async quoteCarrierRates(tenantId: string, query: CarrierRateQuery): Promise<CarrierRateQuote[]> {
    const { rows } = await this.db.query(
      `select r.id, r.carrier_id, r.service_level, r.transit_days, r.amount, r.currency,
              r.valid_from, r.valid_to, c.name as carrier_name
         from mdm.carrier_rate r
         join mdm.carrier c
           on c.id = r.carrier_id and c.tenant_id = r.tenant_id
        where r.tenant_id = $1
          and r.active = true and c.active = true
          and lower(r.origin_city) = lower($2)
          and lower(r.destination_city) = lower($3)
          and ($4 = '' or r.service_level = $4)
          and (r.valid_from is null or r.valid_from <= current_date)
          and (r.valid_to is null or r.valid_to >= current_date)
        order by r.amount asc, r.transit_days asc`,
      [tenantId, query.originCity, query.destinationCity, query.serviceLevel ?? ""],
    );
    return rows.map((row) => ({
      carrierId: String(row["carrier_id"]),
      carrierName: String(row["carrier_name"]),
      serviceLevel: String(row["service_level"]),
      transitDays: Number(row["transit_days"]),
      amount: { amount: Number(row["amount"]), currency: String(row["currency"]) },
      validFrom: row["valid_from"] == null ? null : String(row["valid_from"]).slice(0, 10),
      validTo: row["valid_to"] == null ? null : String(row["valid_to"]).slice(0, 10),
    }));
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
    const { rows } = await this.db.query(
      `select id, name from mdm.${table} where tenant_id = $1 and id = any($2::uuid[])`,
      [tenantId, ids],
    );
    return new Map(rows.map((row) => [String(row["id"]), String(row["name"])]));
  }

  async updateCustomer(
    tenantId: string,
    id: string,
    input: UpdateCustomerInput,
  ): Promise<Customer | null> {
    const row = await this.update("customer", tenantId, id, input, CUSTOMER_COLUMNS);
    return row ? mapCustomer(row) : null;
  }

  async updateWarehouse(
    tenantId: string,
    id: string,
    input: UpdateWarehouseInput,
  ): Promise<Warehouse | null> {
    const row = await this.update("warehouse", tenantId, id, input, WAREHOUSE_COLUMNS);
    return row ? mapWarehouse(row) : null;
  }

  async updateCarrier(
    tenantId: string,
    id: string,
    input: UpdateCarrierInput,
  ): Promise<Carrier | null> {
    const row = await this.update("carrier", tenantId, id, input, CARRIER_COLUMNS);
    return row ? mapCarrier(row) : null;
  }

  async updateItem(tenantId: string, id: string, input: UpdateItemInput): Promise<Item | null> {
    const row = await this.update("item", tenantId, id, input, ITEM_COLUMNS);
    return row ? mapItem(row) : null;
  }

  async archiveCustomer(tenantId: string, id: string): Promise<Customer | null> {
    const row = await this.archive("customer", tenantId, id);
    return row ? mapCustomer(row) : null;
  }

  async archiveWarehouse(tenantId: string, id: string): Promise<Warehouse | null> {
    const row = await this.archive("warehouse", tenantId, id);
    return row ? mapWarehouse(row) : null;
  }

  async archiveCarrier(tenantId: string, id: string): Promise<Carrier | null> {
    const row = await this.archive("carrier", tenantId, id);
    return row ? mapCarrier(row) : null;
  }

  async archiveItem(tenantId: string, id: string): Promise<Item | null> {
    const row = await this.archive("item", tenantId, id);
    return row ? mapItem(row) : null;
  }

  private async update(
    table: MdmTable,
    tenantId: string,
    id: string,
    input: object,
    columns: Record<string, string>,
  ): Promise<Record<string, unknown> | null> {
    const values: unknown[] = [tenantId, id];
    const assignments: string[] = [];
    for (const [key, value] of Object.entries(input)) {
      const column = columns[key];
      if (!column || value === undefined) continue;
      values.push(value);
      assignments.push(`${column} = $${values.length}`);
    }
    if (assignments.length === 0) return null;
    const { rows } = await this.db.query(
      `update mdm.${table} set ${assignments.join(", ")} where tenant_id = $1 and id = $2 returning *`,
      values,
    );
    return rows[0] ?? null;
  }

  private async archive(
    table: MdmTable,
    tenantId: string,
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const { rows } = await this.db.query(
      `update mdm.${table} set active = false where tenant_id = $1 and id = $2 returning *`,
      [tenantId, id],
    );
    return rows[0] ?? null;
  }
}
