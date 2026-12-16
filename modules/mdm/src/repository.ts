import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import type {
  Carrier,
  CarrierRateQuery,
  CarrierRateQuote,
  Customer,
  CustomerCredit,
  Item,
  Warehouse,
} from "@logistics/contracts";
import type { DuplicateCustomer } from "./duplicates.ts";
import type {
  Address,
  AddressFilters,
  CreateCustomerContactInput,
  CreateCustomerInput,
  CreateDriverInput,
  CreateDriverScheduleInput,
  CreateHolidayInput,
  CreateServiceAreaInput,
  CreateItemAttachmentInput,
  CreateItemInput,
  CreateItemPackageInput,
  CreateWarehouseInput,
  ChangeRequest,
  ChangeRequestStatus,
  CreateChangeRequestInput,
  CustomerContact,
  CustomerCreditLimit,
  Driver,
  DriverFilters,
  DriverSchedule,
  DriverScheduleFilters,
  Holiday,
  HolidayFilters,
  ItemAttachment,
  ItemPackage,
  ServiceArea,
  ServiceAreaFilters,
  CarrierContract,
  CarrierContractFilters,
  CarrierQualification,
  CarrierQualificationFilters,
  CarrierRate,
  CarrierRateFilters,
  CreateAddressInput,
  CreateCarrierContractInput,
  CreateCarrierQualificationInput,
  CreateCarrierRateInput,
  UpdateAddressInput,
  UpdateCarrierInput,
  UpdateDriverInput,
  UpdateHolidayInput,
  UpdateCarrierRateInput,
  UpdateCustomerContactInput,
  UpdateCustomerCreditLimitInput,
  UpdateCustomerInput,
  UpdateItemInput,
  UpdateItemPackageInput,
  UpdateServiceAreaInput,
  UpdateVehicleTypeInput,
  UpdateWarehouseInput,
  VehicleType,
  VehicleTypeFilters,
  CreateVehicleTypeInput,
} from "./schemas.ts";

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function dateOnly(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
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

export function mapCustomerVersion(row: Record<string, unknown>): Customer {
  return {
    id: String(row["customer_id"]),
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

export function mapWarehouseVersion(row: Record<string, unknown>): Warehouse {
  return {
    id: String(row["warehouse_id"]),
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
    dangerousGoods: Boolean(row["dangerous_goods"]),
    hazardClass: row["hazard_class"] == null ? null : String(row["hazard_class"]),
    unNumber: row["un_number"] == null ? null : String(row["un_number"]),
  };
}

export function mapItemVersion(row: Record<string, unknown>): Item {
  return {
    id: String(row["item_id"]),
    sku: String(row["sku"]),
    name: String(row["name"]),
    unit: String(row["unit"]),
    weightKg: Number(row["weight_kg"] ?? 0),
    volumeM3: Number(row["volume_m3"] ?? 0),
    batchTracked: Boolean(row["batch_tracked"]),
    expiryTracked: Boolean(row["expiry_tracked"]),
    dangerousGoods: Boolean(row["dangerous_goods"]),
    hazardClass: row["hazard_class"] == null ? null : String(row["hazard_class"]),
    unNumber: row["un_number"] == null ? null : String(row["un_number"]),
  };
}

type MdmTable =
  | "customer"
  | "warehouse"
  | "carrier"
  | "item"
  | "address"
  | "vehicle_type"
  | "driver"
  | "holiday";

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
  dangerousGoods: "dangerous_goods",
  hazardClass: "hazard_class",
  unNumber: "un_number",
};

const ADDRESS_COLUMNS: Record<string, string> = {
  label: "label",
  line1: "line1",
  line2: "line2",
  city: "city",
  postalCode: "postal_code",
  country: "country",
  latitude: "latitude",
  longitude: "longitude",
};

const VEHICLE_TYPE_COLUMNS: Record<string, string> = {
  code: "code",
  name: "name",
  maxWeightKg: "max_weight_kg",
  maxVolumeM3: "max_volume_m3",
};

const DRIVER_COLUMNS: Record<string, string> = {
  code: "code",
  name: "name",
  phone: "phone",
  licenseNo: "license_no",
  licenseExpiresOn: "license_expires_on",
};

const ITEM_PACKAGE_COLUMNS: Record<string, string> = {
  unit: "unit",
  factor: "factor",
  barcode: "barcode",
  isDefault: "is_default",
};

const CUSTOMER_CONTACT_COLUMNS: Record<string, string> = {
  name: "name",
  email: "email",
  phone: "phone",
  title: "title",
  isPrimary: "is_primary",
};

const SERVICE_AREA_COLUMNS: Record<string, string> = {
  city: "city",
  region: "region",
  radiusKm: "radius_km",
  active: "active",
};

const HOLIDAY_COLUMNS: Record<string, string> = {
  region: "region",
  date: "date",
  name: "name",
};

export function mapCarrierRate(row: Record<string, unknown>): CarrierRate {
  return {
    id: String(row["id"]),
    carrierId: String(row["carrier_id"]),
    carrierName: String(row["carrier_name"]),
    originCity: String(row["origin_city"]),
    destinationCity: String(row["destination_city"]),
    serviceLevel: String(row["service_level"]),
    transitDays: Number(row["transit_days"]),
    amount: { amount: Number(row["amount"]), currency: String(row["currency"]) },
    validFrom: dateOnly(row["valid_from"]),
    validTo: dateOnly(row["valid_to"]),
    active: Boolean(row["active"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapCarrierContract(row: Record<string, unknown>): CarrierContract {
  return {
    id: String(row["id"]),
    carrierId: String(row["carrier_id"]),
    carrierName: String(row["carrier_name"]),
    contractNo: String(row["contract_no"]),
    validFrom: dateOnly(row["valid_from"]) ?? "",
    validTo: dateOnly(row["valid_to"]) ?? "",
    notes: row["notes"] == null ? null : String(row["notes"]),
    archivedAt: row["archived_at"] == null ? null : iso(row["archived_at"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapAddress(row: Record<string, unknown>): Address {
  return {
    id: String(row["id"]),
    ownerType: String(row["owner_type"]) as Address["ownerType"],
    ownerId: String(row["owner_id"]),
    label: String(row["label"]),
    line1: String(row["line1"]),
    line2: row["line2"] == null ? null : String(row["line2"]),
    city: String(row["city"]),
    postalCode: row["postal_code"] == null ? null : String(row["postal_code"]),
    country: String(row["country"]),
    latitude: row["latitude"] == null ? null : Number(row["latitude"]),
    longitude: row["longitude"] == null ? null : Number(row["longitude"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapVehicleType(row: Record<string, unknown>): VehicleType {
  return {
    id: String(row["id"]),
    code: String(row["code"]),
    name: String(row["name"]),
    maxWeightKg: Number(row["max_weight_kg"]),
    maxVolumeM3: Number(row["max_volume_m3"]),
    active: Boolean(row["active"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapDriver(row: Record<string, unknown>): Driver {
  return {
    id: String(row["id"]),
    code: String(row["code"]),
    name: String(row["name"]),
    phone: row["phone"] == null ? null : String(row["phone"]),
    licenseNo: String(row["license_no"]),
    licenseExpiresOn: dateOnly(row["license_expires_on"]) ?? "",
    active: Boolean(row["active"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapItemPackage(row: Record<string, unknown>): ItemPackage {
  return {
    id: String(row["id"]),
    itemId: String(row["item_id"]),
    unit: String(row["unit"]),
    factor: Number(row["factor"]),
    barcode: row["barcode"] == null ? null : String(row["barcode"]),
    isDefault: Boolean(row["is_default"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapCarrierQualification(row: Record<string, unknown>): CarrierQualification {
  return {
    id: String(row["id"]),
    carrierId: String(row["carrier_id"]),
    carrierName: String(row["carrier_name"]),
    type: String(row["type"]) as CarrierQualification["type"],
    referenceNo: String(row["reference_no"]),
    validFrom: dateOnly(row["valid_from"]) ?? "",
    validTo: dateOnly(row["valid_to"]) ?? "",
    notes: row["notes"] == null ? null : String(row["notes"]),
    archivedAt: row["archived_at"] == null ? null : iso(row["archived_at"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapCustomerContact(row: Record<string, unknown>): CustomerContact {
  return {
    id: String(row["id"]),
    customerId: String(row["customer_id"]),
    name: String(row["name"]),
    email: row["email"] == null ? null : String(row["email"]),
    phone: row["phone"] == null ? null : String(row["phone"]),
    title: row["title"] == null ? null : String(row["title"]),
    isPrimary: Boolean(row["is_primary"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapServiceArea(row: Record<string, unknown>): ServiceArea {
  return {
    id: String(row["id"]),
    carrierId: String(row["carrier_id"]),
    city: String(row["city"]),
    region: String(row["region"]),
    radiusKm: Number(row["radius_km"]),
    active: Boolean(row["active"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapHoliday(row: Record<string, unknown>): Holiday {
  return {
    id: String(row["id"]),
    region: String(row["region"]),
    date: dateOnly(row["date"]) ?? "",
    name: String(row["name"]),
    createdAt: iso(row["created_at"]),
  };
}

export function mapItemAttachment(row: Record<string, unknown>): ItemAttachment {
  return {
    id: String(row["id"]),
    itemId: String(row["item_id"]),
    fileId: String(row["file_id"]),
    kind: String(row["kind"]) as ItemAttachment["kind"],
    createdAt: iso(row["created_at"]),
  };
}

export function mapCustomerCreditLimit(row: Record<string, unknown>): CustomerCreditLimit {
  return {
    creditLimit: row["credit_limit"] == null ? null : Number(row["credit_limit"]),
    currency: String(row["credit_currency"]),
  };
}

export function mapChangeRequest(row: Record<string, unknown>): ChangeRequest {
  const rawChanges = row["changes"];
  return {
    id: String(row["id"]),
    entityType: String(row["entity_type"]) as ChangeRequest["entityType"],
    entityId: String(row["entity_id"]),
    changes:
      typeof rawChanges === "string"
        ? (JSON.parse(rawChanges) as Record<string, unknown>)
        : (rawChanges as Record<string, unknown>),
    status: String(row["status"]) as ChangeRequest["status"],
    proposedBy: String(row["proposed_by"]),
    reviewedBy: row["reviewed_by"] == null ? null : String(row["reviewed_by"]),
    reviewNote: row["review_note"] == null ? null : String(row["review_note"]),
    createdAt: iso(row["created_at"]),
    reviewedAt: row["reviewed_at"] == null ? null : iso(row["reviewed_at"]),
  };
}

export function mapDriverSchedule(row: Record<string, unknown>): DriverSchedule {
  return {
    id: String(row["id"]),
    driverId: String(row["driver_id"]),
    startsAt: iso(row["starts_at"]),
    endsAt: iso(row["ends_at"]),
    note: row["note"] == null ? null : String(row["note"]),
    createdBy: String(row["created_by"]),
    createdAt: iso(row["created_at"]),
    updatedAt: iso(row["updated_at"]),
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

  async getCustomerInternalReferences(
    tenantId: string,
    customerId: string,
  ): Promise<string[]> {
    const { rows } = await this.db.query(
      `select distinct ref
         from (
           select 'customer_contact' as ref
             from mdm.customer_contact
            where tenant_id = $1 and customer_id = $2
           union all
           select 'change_request' as ref
             from mdm.change_request
            where tenant_id = $1 and entity_type = 'customer' and entity_id = $2
           union all
           select 'address' as ref
             from mdm.address
            where tenant_id = $1 and owner_type = 'customer' and owner_id = $2
         ) refs
        order by ref`,
      [tenantId, customerId],
    );
    return rows.map((row) => String(row["ref"]));
  }

  async deleteCustomer(tenantId: string, id: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from mdm.customer where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return Boolean(rowCount);
  }

  async getCustomerAsOf(tenantId: string, id: string, asOf: string): Promise<Customer | null> {
    const { rows } = await this.db.query(
      `select * from mdm.customer_version
        where tenant_id = $1 and customer_id = $2
          and effective_from <= $3::date
          and (effective_to is null or $3::date < effective_to)
        order by effective_from desc, version desc
        limit 1`,
      [tenantId, id, asOf],
    );
    return rows[0] ? mapCustomerVersion(rows[0]) : null;
  }

  async listCustomersForDuplicateScan(tenantId: string): Promise<DuplicateCustomer[]> {
    const { rows } = await this.db.query(
      `select id, code, name, email, contact_phone
         from mdm.customer
        where tenant_id = $1
        order by created_at asc`,
      [tenantId],
    );
    return rows.map((row) => ({
      id: String(row["id"]),
      code: String(row["code"]),
      name: String(row["name"]),
      email: row["email"] == null ? null : String(row["email"]),
      phone: row["contact_phone"] == null ? null : String(row["contact_phone"]),
    }));
  }

  async getCustomerCreditLimit(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerCreditLimit | null> {
    const { rows } = await this.db.query(
      `select credit_limit, credit_currency from mdm.customer
        where tenant_id = $1 and id = $2`,
      [tenantId, customerId],
    );
    return rows[0] ? mapCustomerCreditLimit(rows[0]) : null;
  }

  async getCustomerCredit(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerCredit | null> {
    const credit = await this.getCustomerCreditLimit(tenantId, customerId);
    if (!credit || credit.creditLimit === null) return null;
    return { limit: credit.creditLimit, currency: credit.currency };
  }

  async updateCustomerCreditLimit(
    tenantId: string,
    customerId: string,
    input: UpdateCustomerCreditLimitInput,
  ): Promise<CustomerCreditLimit | null> {
    const { rows } = await this.db.query(
      `update mdm.customer
          set credit_limit = $3,
              credit_currency = coalesce($4, credit_currency)
        where tenant_id = $1 and id = $2
        returning credit_limit, credit_currency`,
      [tenantId, customerId, input.creditLimit, input.currency ?? null],
    );
    return rows[0] ? mapCustomerCreditLimit(rows[0]) : null;
  }

  async getWarehouse(tenantId: string, id: string): Promise<Warehouse | null> {
    const { rows } = await this.db.query(
      `select * from mdm.warehouse where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapWarehouse(rows[0]) : null;
  }

  async getWarehouseAsOf(tenantId: string, id: string, asOf: string): Promise<Warehouse | null> {
    const { rows } = await this.db.query(
      `select * from mdm.warehouse_version
        where tenant_id = $1 and warehouse_id = $2
          and effective_from <= $3::date
          and (effective_to is null or $3::date < effective_to)
        order by effective_from desc, version desc
        limit 1`,
      [tenantId, id, asOf],
    );
    return rows[0] ? mapWarehouseVersion(rows[0]) : null;
  }

  async listWarehouses(tenantId: string): Promise<Warehouse[]> {
    const { rows } = await this.db.query(
      `select * from mdm.warehouse where tenant_id = $1 order by created_at asc limit 200`,
      [tenantId],
    );
    return rows.map(mapWarehouse);
  }

  async createWarehouse(
    tenantId: string,
    input: CreateWarehouseInput,
    code: string,
    effectiveDate: string,
  ): Promise<Warehouse> {
    const id = randomUUID();
    const { rows } = await this.db.query(
      `insert into mdm.warehouse (id, tenant_id, code, name, city, address)
       values ($1, $2, $3, $4, $5, $6)
       returning *`,
      [id, tenantId, code, input.name, input.city, input.address ?? null],
    );
    const warehouse = mapWarehouse(rows[0]!);
    await this.insertWarehouseVersion(tenantId, id, 1, warehouse, effectiveDate);
    return warehouse;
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
      validFrom: dateOnly(row["valid_from"]),
      validTo: dateOnly(row["valid_to"]),
    }));
  }

  async listCarrierRates(
    tenantId: string,
    query: CarrierRateFilters,
  ): Promise<{ items: CarrierRate[]; total: number }> {
    const filters = [
      tenantId,
      query.carrierId ?? null,
      query.originCity ?? null,
      query.destinationCity ?? null,
      query.serviceLevel ?? null,
      query.active ?? null,
      query.validFrom ?? null,
      query.validTo ?? null,
    ];
    const where = `from mdm.carrier_rate r
         join mdm.carrier c
           on c.id = r.carrier_id and c.tenant_id = r.tenant_id
        where r.tenant_id = $1
          and ($2::uuid is null or r.carrier_id = $2)
          and ($3::text is null or lower(r.origin_city) = lower($3))
          and ($4::text is null or lower(r.destination_city) = lower($4))
          and ($5::text is null or r.service_level = $5)
          and ($6::boolean is null or r.active = $6)
          and ($7::date is null or r.valid_to is null or r.valid_to >= $7)
          and ($8::date is null or r.valid_from is null or r.valid_from <= $8)`;
    const { rows } = await this.db.query(
      `select r.*, c.name as carrier_name ${where}
        order by r.created_at desc
        limit $9 offset $10`,
      [...filters, query.pageSize, (query.page - 1) * query.pageSize],
    );
    const { rows: countRows } = await this.db.query(
      `select count(*)::int as total ${where}`,
      filters,
    );
    return {
      items: rows.map(mapCarrierRate),
      total: Number(countRows[0]?.["total"] ?? 0),
    };
  }

  async getCarrierRate(tenantId: string, id: string): Promise<CarrierRate | null> {
    const { rows } = await this.db.query(
      `select r.*, c.name as carrier_name
         from mdm.carrier_rate r
         join mdm.carrier c
           on c.id = r.carrier_id and c.tenant_id = r.tenant_id
        where r.tenant_id = $1 and r.id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapCarrierRate(rows[0]) : null;
  }

  async createCarrierRate(tenantId: string, input: CreateCarrierRateInput): Promise<CarrierRate> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.carrier_rate
         (id, tenant_id, carrier_id, origin_city, destination_city, service_level,
          transit_days, amount, currency, valid_from, valid_to)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        tenantId,
        input.carrierId,
        input.originCity,
        input.destinationCity,
        input.serviceLevel ?? "STANDARD",
        input.transitDays ?? 3,
        input.amount.amount,
        input.amount.currency,
        input.validFrom ?? null,
        input.validTo ?? null,
      ],
    );
    const rate = await this.getCarrierRate(tenantId, id);
    if (!rate) throw new Error("carrier rate was not persisted");
    return rate;
  }

  async updateCarrierRate(
    tenantId: string,
    id: string,
    input: UpdateCarrierRateInput,
  ): Promise<CarrierRate | null> {
    const values: unknown[] = [tenantId, id];
    const assignments: string[] = [];
    const add = (column: string, value: unknown): void => {
      values.push(value);
      assignments.push(`${column} = $${values.length}`);
    };
    if (input.carrierId !== undefined) add("carrier_id", input.carrierId);
    if (input.originCity !== undefined) add("origin_city", input.originCity);
    if (input.destinationCity !== undefined) add("destination_city", input.destinationCity);
    if (input.serviceLevel !== undefined) add("service_level", input.serviceLevel);
    if (input.transitDays !== undefined) add("transit_days", input.transitDays);
    if (input.amount !== undefined) {
      add("amount", input.amount.amount);
      add("currency", input.amount.currency);
    }
    if (input.validFrom !== undefined) add("valid_from", input.validFrom);
    if (input.validTo !== undefined) add("valid_to", input.validTo);
    if (assignments.length === 0) return this.getCarrierRate(tenantId, id);
    const { rowCount } = await this.db.query(
      `update mdm.carrier_rate set ${assignments.join(", ")}
        where tenant_id = $1 and id = $2`,
      values,
    );
    if (!rowCount) return null;
    return this.getCarrierRate(tenantId, id);
  }

  async archiveCarrierRate(tenantId: string, id: string): Promise<CarrierRate | null> {
    const { rowCount } = await this.db.query(
      `update mdm.carrier_rate set active = false where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    if (!rowCount) return null;
    return this.getCarrierRate(tenantId, id);
  }

  async getActiveCarrierContract(
    tenantId: string,
    carrierId: string,
    on?: string,
  ): Promise<CarrierContract | null> {
    const day = on ?? new Date().toISOString().slice(0, 10);
    const { rows } = await this.db.query(
      `select ct.*, c.name as carrier_name
         from mdm.carrier_contract ct
         join mdm.carrier c
           on c.id = ct.carrier_id and c.tenant_id = ct.tenant_id
        where ct.tenant_id = $1
          and ct.carrier_id = $2
          and ct.archived_at is null
          and ct.valid_from <= $3::date
          and ct.valid_to >= $3::date
        order by ct.valid_to desc, ct.created_at desc
        limit 1`,
      [tenantId, carrierId, day],
    );
    return rows[0] ? mapCarrierContract(rows[0]) : null;
  }

  async listCarrierContracts(
    tenantId: string,
    query: CarrierContractFilters,
  ): Promise<CarrierContract[]> {
    const { rows } = await this.db.query(
      `select ct.*, c.name as carrier_name
         from mdm.carrier_contract ct
         join mdm.carrier c
           on c.id = ct.carrier_id and c.tenant_id = ct.tenant_id
        where ct.tenant_id = $1
          and ($2::uuid is null or ct.carrier_id = $2)
          and ($3::boolean is null
               or ($3 = true and ct.archived_at is null)
               or ($3 = false and ct.archived_at is not null))
        order by ct.created_at desc
        limit 200`,
      [tenantId, query.carrierId ?? null, query.active ?? null],
    );
    return rows.map(mapCarrierContract);
  }

  async getCarrierContract(tenantId: string, id: string): Promise<CarrierContract | null> {
    const { rows } = await this.db.query(
      `select ct.*, c.name as carrier_name
         from mdm.carrier_contract ct
         join mdm.carrier c
           on c.id = ct.carrier_id and c.tenant_id = ct.tenant_id
        where ct.tenant_id = $1 and ct.id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapCarrierContract(rows[0]) : null;
  }

  async createCarrierContract(
    tenantId: string,
    input: CreateCarrierContractInput,
  ): Promise<CarrierContract> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.carrier_contract
         (id, tenant_id, carrier_id, contract_no, valid_from, valid_to, notes)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        input.carrierId,
        input.contractNo,
        input.validFrom,
        input.validTo,
        input.notes ?? null,
      ],
    );
    const contract = await this.getCarrierContract(tenantId, id);
    if (!contract) throw new Error("carrier contract was not persisted");
    return contract;
  }

  async archiveCarrierContract(tenantId: string, id: string): Promise<CarrierContract | null> {
    const { rowCount } = await this.db.query(
      `update mdm.carrier_contract set archived_at = coalesce(archived_at, now())
        where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    if (!rowCount) return null;
    return this.getCarrierContract(tenantId, id);
  }

  async listCarrierQualifications(
    tenantId: string,
    query: CarrierQualificationFilters,
  ): Promise<CarrierQualification[]> {
    const { rows } = await this.db.query(
      `select q.*, c.name as carrier_name
         from mdm.carrier_qualification q
         join mdm.carrier c
           on c.id = q.carrier_id and c.tenant_id = q.tenant_id
        where q.tenant_id = $1
          and ($2::uuid is null or q.carrier_id = $2)
          and ($3::boolean is null
               or ($3 = true and q.archived_at is null)
               or ($3 = false and q.archived_at is not null))
        order by q.valid_to asc, q.created_at asc
        limit 200`,
      [tenantId, query.carrierId ?? null, query.active ?? null],
    );
    return rows.map(mapCarrierQualification);
  }

  async getCarrierQualification(
    tenantId: string,
    id: string,
  ): Promise<CarrierQualification | null> {
    const { rows } = await this.db.query(
      `select q.*, c.name as carrier_name
         from mdm.carrier_qualification q
         join mdm.carrier c
           on c.id = q.carrier_id and c.tenant_id = q.tenant_id
        where q.tenant_id = $1 and q.id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapCarrierQualification(rows[0]) : null;
  }

  async createCarrierQualification(
    tenantId: string,
    input: CreateCarrierQualificationInput,
  ): Promise<CarrierQualification> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.carrier_qualification
         (id, tenant_id, carrier_id, type, reference_no, valid_from, valid_to, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        input.carrierId,
        input.type,
        input.referenceNo,
        input.validFrom,
        input.validTo,
        input.notes ?? null,
      ],
    );
    const qualification = await this.getCarrierQualification(tenantId, id);
    if (!qualification) throw new Error("carrier qualification was not persisted");
    return qualification;
  }

  async archiveCarrierQualification(
    tenantId: string,
    id: string,
  ): Promise<CarrierQualification | null> {
    const { rowCount } = await this.db.query(
      `update mdm.carrier_qualification set archived_at = coalesce(archived_at, now())
        where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    if (!rowCount) return null;
    return this.getCarrierQualification(tenantId, id);
  }

  async hasActiveCarrierQualification(
    tenantId: string,
    carrierId: string,
    type: CarrierQualification["type"],
    on?: string,
  ): Promise<boolean> {
    const day = on ?? new Date().toISOString().slice(0, 10);
    const { rows } = await this.db.query(
      `select exists (
         select 1
           from mdm.carrier_qualification
          where tenant_id = $1
            and carrier_id = $2
            and type = $3
            and archived_at is null
            and valid_from <= $4::date
            and valid_to >= $4::date
       ) as active`,
      [tenantId, carrierId, type, day],
    );
    return Boolean(rows[0]?.["active"]);
  }

  async listServiceAreas(
    tenantId: string,
    carrierId: string,
    query: ServiceAreaFilters,
  ): Promise<ServiceArea[]> {
    const { rows } = await this.db.query(
      `select * from mdm.service_area
        where tenant_id = $1 and carrier_id = $2
          and ($3::boolean is null or active = $3)
        order by city asc, region asc, created_at asc
        limit 200`,
      [tenantId, carrierId, query.active ?? null],
    );
    return rows.map(mapServiceArea);
  }

  async getServiceArea(
    tenantId: string,
    carrierId: string,
    areaId: string,
  ): Promise<ServiceArea | null> {
    const { rows } = await this.db.query(
      `select * from mdm.service_area
        where tenant_id = $1 and carrier_id = $2 and id = $3`,
      [tenantId, carrierId, areaId],
    );
    return rows[0] ? mapServiceArea(rows[0]) : null;
  }

  async createServiceArea(
    tenantId: string,
    carrierId: string,
    input: CreateServiceAreaInput,
  ): Promise<ServiceArea> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.service_area
         (id, tenant_id, carrier_id, city, region, radius_km, active)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        carrierId,
        input.city,
        input.region,
        input.radiusKm,
        input.active ?? true,
      ],
    );
    const area = await this.getServiceArea(tenantId, carrierId, id);
    if (!area) throw new Error("service area was not persisted");
    return area;
  }

  async updateServiceArea(
    tenantId: string,
    carrierId: string,
    areaId: string,
    input: UpdateServiceAreaInput,
  ): Promise<ServiceArea | null> {
    const values: unknown[] = [tenantId, carrierId, areaId];
    const assignments: string[] = [];
    for (const [key, value] of Object.entries(input)) {
      const column = SERVICE_AREA_COLUMNS[key];
      if (!column || value === undefined) continue;
      values.push(value);
      assignments.push(`${column} = $${values.length}`);
    }
    if (assignments.length === 0) return this.getServiceArea(tenantId, carrierId, areaId);
    const { rowCount } = await this.db.query(
      `update mdm.service_area set ${assignments.join(", ")}
        where tenant_id = $1 and carrier_id = $2 and id = $3`,
      values,
    );
    if (!rowCount) return null;
    return this.getServiceArea(tenantId, carrierId, areaId);
  }

  async deleteServiceArea(
    tenantId: string,
    carrierId: string,
    areaId: string,
  ): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from mdm.service_area
        where tenant_id = $1 and carrier_id = $2 and id = $3`,
      [tenantId, carrierId, areaId],
    );
    return Boolean(rowCount);
  }

  async listHolidays(tenantId: string, query: HolidayFilters): Promise<Holiday[]> {
    const { rows } = await this.db.query(
      `select * from mdm.holiday
        where tenant_id = $1
          and ($2::text is null or region = $2)
          and ($3::date is null or date >= $3)
          and ($4::date is null or date <= $4)
        order by date asc, region asc
        limit 500`,
      [tenantId, query.region ?? null, query.from ?? null, query.to ?? null],
    );
    return rows.map(mapHoliday);
  }

  async getHoliday(tenantId: string, id: string): Promise<Holiday | null> {
    const { rows } = await this.db.query(
      `select * from mdm.holiday where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapHoliday(rows[0]) : null;
  }

  async createHoliday(tenantId: string, input: CreateHolidayInput): Promise<Holiday> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.holiday (id, tenant_id, region, date, name)
       values ($1, $2, $3, $4, $5)`,
      [id, tenantId, input.region, input.date, input.name],
    );
    const holiday = await this.getHoliday(tenantId, id);
    if (!holiday) throw new Error("holiday was not persisted");
    return holiday;
  }

  async updateHoliday(
    tenantId: string,
    id: string,
    input: UpdateHolidayInput,
  ): Promise<Holiday | null> {
    const row = await this.update("holiday", tenantId, id, input, HOLIDAY_COLUMNS);
    return row ? mapHoliday(row) : null;
  }

  async deleteHoliday(tenantId: string, id: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from mdm.holiday where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return Boolean(rowCount);
  }

  async listItemAttachments(tenantId: string, itemId: string): Promise<ItemAttachment[]> {
    const { rows } = await this.db.query(
      `select * from mdm.item_attachment
        where tenant_id = $1 and item_id = $2
        order by created_at asc`,
      [tenantId, itemId],
    );
    return rows.map(mapItemAttachment);
  }

  async getItemAttachment(
    tenantId: string,
    itemId: string,
    attachmentId: string,
  ): Promise<ItemAttachment | null> {
    const { rows } = await this.db.query(
      `select * from mdm.item_attachment
        where tenant_id = $1 and item_id = $2 and id = $3`,
      [tenantId, itemId, attachmentId],
    );
    return rows[0] ? mapItemAttachment(rows[0]) : null;
  }

  async createItemAttachment(
    tenantId: string,
    itemId: string,
    input: CreateItemAttachmentInput,
  ): Promise<ItemAttachment> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.item_attachment (id, tenant_id, item_id, file_id, kind)
       values ($1, $2, $3, $4, $5)`,
      [id, tenantId, itemId, input.fileId, input.kind ?? "OTHER"],
    );
    const attachment = await this.getItemAttachment(tenantId, itemId, id);
    if (!attachment) throw new Error("item attachment was not persisted");
    return attachment;
  }

  async deleteItemAttachment(
    tenantId: string,
    itemId: string,
    attachmentId: string,
  ): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from mdm.item_attachment
        where tenant_id = $1 and item_id = $2 and id = $3`,
      [tenantId, itemId, attachmentId],
    );
    return Boolean(rowCount);
  }

  async listAddresses(tenantId: string, query: AddressFilters): Promise<Address[]> {
    const { rows } = await this.db.query(
      `select * from mdm.address
        where tenant_id = $1
          and ($2::text is null or owner_type = $2)
          and ($3::uuid is null or owner_id = $3)
        order by created_at asc
        limit 200`,
      [tenantId, query.ownerType ?? null, query.ownerId ?? null],
    );
    return rows.map(mapAddress);
  }

  async getAddress(tenantId: string, id: string): Promise<Address | null> {
    const { rows } = await this.db.query(
      `select * from mdm.address where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapAddress(rows[0]) : null;
  }

  async createAddress(tenantId: string, input: CreateAddressInput): Promise<Address> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.address
         (id, tenant_id, owner_type, owner_id, label, line1, line2, city, postal_code,
          country, latitude, longitude)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        tenantId,
        input.ownerType,
        input.ownerId,
        input.label,
        input.line1,
        input.line2 ?? null,
        input.city,
        input.postalCode ?? null,
        input.country,
        input.latitude ?? null,
        input.longitude ?? null,
      ],
    );
    const address = await this.getAddress(tenantId, id);
    if (!address) throw new Error("address was not persisted");
    return address;
  }

  async updateAddress(
    tenantId: string,
    id: string,
    input: UpdateAddressInput,
  ): Promise<Address | null> {
    const row = await this.update("address", tenantId, id, input, ADDRESS_COLUMNS);
    return row ? mapAddress(row) : null;
  }

  async deleteAddress(tenantId: string, id: string): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from mdm.address where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return Boolean(rowCount);
  }

  async listVehicleTypes(tenantId: string, query: VehicleTypeFilters): Promise<VehicleType[]> {
    const { rows } = await this.db.query(
      `select * from mdm.vehicle_type
        where tenant_id = $1
          and ($2::boolean is null or active = $2)
        order by created_at asc
        limit 200`,
      [tenantId, query.active ?? null],
    );
    return rows.map(mapVehicleType);
  }

  async getVehicleType(tenantId: string, id: string): Promise<VehicleType | null> {
    const { rows } = await this.db.query(
      `select * from mdm.vehicle_type where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapVehicleType(rows[0]) : null;
  }

  async createVehicleType(tenantId: string, input: CreateVehicleTypeInput): Promise<VehicleType> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.vehicle_type
         (id, tenant_id, code, name, max_weight_kg, max_volume_m3)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, tenantId, input.code, input.name, input.maxWeightKg, input.maxVolumeM3],
    );
    const vehicleType = await this.getVehicleType(tenantId, id);
    if (!vehicleType) throw new Error("vehicle type was not persisted");
    return vehicleType;
  }

  async updateVehicleType(
    tenantId: string,
    id: string,
    input: UpdateVehicleTypeInput,
  ): Promise<VehicleType | null> {
    const row = await this.update("vehicle_type", tenantId, id, input, VEHICLE_TYPE_COLUMNS);
    return row ? mapVehicleType(row) : null;
  }

  async archiveVehicleType(tenantId: string, id: string): Promise<VehicleType | null> {
    const row = await this.archive("vehicle_type", tenantId, id);
    return row ? mapVehicleType(row) : null;
  }

  async listDrivers(tenantId: string, query: DriverFilters): Promise<Driver[]> {
    const { rows } = await this.db.query(
      `select * from mdm.driver
        where tenant_id = $1
          and ($2::boolean is null or active = $2)
          and ($3::date is null or license_expires_on <= $3)
        order by license_expires_on asc, created_at asc
        limit 200`,
      [tenantId, query.active ?? null, query.expiringBefore ?? null],
    );
    return rows.map(mapDriver);
  }

  async getDriver(tenantId: string, id: string): Promise<Driver | null> {
    const { rows } = await this.db.query(
      `select * from mdm.driver where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async createDriver(tenantId: string, input: CreateDriverInput): Promise<Driver> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.driver
         (id, tenant_id, code, name, phone, license_no, license_expires_on)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        input.code,
        input.name,
        input.phone ?? null,
        input.licenseNo,
        input.licenseExpiresOn,
      ],
    );
    const driver = await this.getDriver(tenantId, id);
    if (!driver) throw new Error("driver was not persisted");
    return driver;
  }

  async updateDriver(tenantId: string, id: string, input: UpdateDriverInput): Promise<Driver | null> {
    const row = await this.update("driver", tenantId, id, input, DRIVER_COLUMNS);
    return row ? mapDriver(row) : null;
  }

  async archiveDriver(tenantId: string, id: string): Promise<Driver | null> {
    const row = await this.archive("driver", tenantId, id);
    return row ? mapDriver(row) : null;
  }

  async listItemPackages(tenantId: string, itemId: string): Promise<ItemPackage[]> {
    const { rows } = await this.db.query(
      `select * from mdm.item_package
        where tenant_id = $1 and item_id = $2
        order by is_default desc, created_at asc`,
      [tenantId, itemId],
    );
    return rows.map(mapItemPackage);
  }

  async getItemPackage(
    tenantId: string,
    itemId: string,
    packageId: string,
  ): Promise<ItemPackage | null> {
    const { rows } = await this.db.query(
      `select * from mdm.item_package
        where tenant_id = $1 and item_id = $2 and id = $3`,
      [tenantId, itemId, packageId],
    );
    return rows[0] ? mapItemPackage(rows[0]) : null;
  }

  async createItemPackage(
    tenantId: string,
    itemId: string,
    input: CreateItemPackageInput,
  ): Promise<ItemPackage> {
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.item_package
         (id, tenant_id, item_id, unit, factor, barcode, is_default)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        itemId,
        input.unit,
        input.factor,
        input.barcode ?? null,
        input.isDefault ?? false,
      ],
    );
    const itemPackage = await this.getItemPackage(tenantId, itemId, id);
    if (!itemPackage) throw new Error("item package was not persisted");
    return itemPackage;
  }

  async updateItemPackage(
    tenantId: string,
    itemId: string,
    packageId: string,
    input: UpdateItemPackageInput,
  ): Promise<ItemPackage | null> {
    const values: unknown[] = [tenantId, itemId, packageId];
    const assignments: string[] = [];
    for (const [key, value] of Object.entries(input)) {
      const column = ITEM_PACKAGE_COLUMNS[key];
      if (!column || value === undefined) continue;
      values.push(value);
      assignments.push(`${column} = $${values.length}`);
    }
    if (assignments.length === 0) return this.getItemPackage(tenantId, itemId, packageId);
    const { rowCount } = await this.db.query(
      `update mdm.item_package set ${assignments.join(", ")}
        where tenant_id = $1 and item_id = $2 and id = $3`,
      values,
    );
    if (!rowCount) return null;
    return this.getItemPackage(tenantId, itemId, packageId);
  }

  async deleteItemPackage(
    tenantId: string,
    itemId: string,
    packageId: string,
  ): Promise<boolean> {
    const { rowCount } = await this.db.query(
      `delete from mdm.item_package
        where tenant_id = $1 and item_id = $2 and id = $3`,
      [tenantId, itemId, packageId],
    );
    return Boolean(rowCount);
  }

  async listCustomerContacts(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerContact[]> {
    const { rows } = await this.db.query(
      `select * from mdm.customer_contact
        where tenant_id = $1 and customer_id = $2
        order by is_primary desc, created_at asc`,
      [tenantId, customerId],
    );
    return rows.map(mapCustomerContact);
  }

  async getCustomerContact(
    tenantId: string,
    customerId: string,
    contactId: string,
  ): Promise<CustomerContact | null> {
    const { rows } = await this.db.query(
      `select * from mdm.customer_contact
        where tenant_id = $1 and customer_id = $2 and id = $3`,
      [tenantId, customerId, contactId],
    );
    return rows[0] ? mapCustomerContact(rows[0]) : null;
  }

  async createCustomerContact(
    tenantId: string,
    customerId: string,
    input: CreateCustomerContactInput,
  ): Promise<CustomerContact> {
    if (input.isPrimary) {
      await this.clearPrimaryContact(tenantId, customerId);
    }
    const id = randomUUID();
    await this.db.query(
      `insert into mdm.customer_contact
         (id, tenant_id, customer_id, name, email, phone, title, is_primary)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        customerId,
        input.name,
        input.email ?? null,
        input.phone ?? null,
        input.title ?? null,
        input.isPrimary ?? false,
      ],
    );
    const contact = await this.getCustomerContact(tenantId, customerId, id);
    if (!contact) throw new Error("customer contact was not persisted");
    if (contact.isPrimary) {
      await this.syncCustomerPrimaryContact(tenantId, customerId, contact);
    }
    return contact;
  }

  async updateCustomerContact(
    tenantId: string,
    customerId: string,
    contactId: string,
    input: UpdateCustomerContactInput,
  ): Promise<CustomerContact | null> {
    const existing = await this.getCustomerContact(tenantId, customerId, contactId);
    if (!existing) return null;
    if (input.isPrimary === true) {
      await this.clearPrimaryContact(tenantId, customerId, contactId);
    }
    const values: unknown[] = [tenantId, customerId, contactId];
    const assignments: string[] = [];
    for (const [key, value] of Object.entries(input)) {
      const column = CUSTOMER_CONTACT_COLUMNS[key];
      if (!column || value === undefined) continue;
      values.push(value);
      assignments.push(`${column} = $${values.length}`);
    }
    if (assignments.length === 0) return existing;
    const { rowCount } = await this.db.query(
      `update mdm.customer_contact set ${assignments.join(", ")}
        where tenant_id = $1 and customer_id = $2 and id = $3`,
      values,
    );
    if (!rowCount) return null;
    const updated = await this.getCustomerContact(tenantId, customerId, contactId);
    if (!updated) return null;
    if (updated.isPrimary) {
      await this.syncCustomerPrimaryContact(tenantId, customerId, updated);
    } else if (existing.isPrimary) {
      await this.syncCustomerPrimaryContact(tenantId, customerId, null);
    }
    return updated;
  }

  async deleteCustomerContact(
    tenantId: string,
    customerId: string,
    contactId: string,
  ): Promise<boolean> {
    const existing = await this.getCustomerContact(tenantId, customerId, contactId);
    if (!existing) return false;
    const { rowCount } = await this.db.query(
      `delete from mdm.customer_contact
        where tenant_id = $1 and customer_id = $2 and id = $3`,
      [tenantId, customerId, contactId],
    );
    if (!rowCount) return false;
    if (existing.isPrimary) {
      await this.syncCustomerPrimaryContact(tenantId, customerId, null);
    }
    return true;
  }

  private async clearPrimaryContact(
    tenantId: string,
    customerId: string,
    exceptContactId?: string,
  ): Promise<void> {
    await this.db.query(
      `update mdm.customer_contact set is_primary = false
        where tenant_id = $1 and customer_id = $2 and is_primary
          and ($3::uuid is null or id <> $3)`,
      [tenantId, customerId, exceptContactId ?? null],
    );
  }

  private async syncCustomerPrimaryContact(
    tenantId: string,
    customerId: string,
    contact: Pick<CustomerContact, "name" | "phone"> | null,
  ): Promise<void> {
    await this.db.query(
      `update mdm.customer set contact_name = $3, contact_phone = $4
        where tenant_id = $1 and id = $2`,
      [tenantId, customerId, contact?.name ?? null, contact?.phone ?? null],
    );
  }

  async listCustomerCatalogWarehouses(
    tenantId: string,
  ): Promise<Array<{ id: string; code: string; name: string; city: string }>> {
    const { rows } = await this.db.query(
      `select id, code, name, city
         from mdm.warehouse
        where tenant_id = $1 and active = true
        order by name asc, code asc
        limit 500`,
      [tenantId],
    );
    return rows.map((row) => ({
      id: String(row["id"]),
      code: String(row["code"]),
      name: String(row["name"]),
      city: String(row["city"]),
    }));
  }

  async listCustomerCatalogItems(
    tenantId: string,
  ): Promise<Array<{ id: string; sku: string; name: string; unit: string }>> {
    const { rows } = await this.db.query(
      `select id, sku, name, unit
         from mdm.item
        where tenant_id = $1 and active = true
        order by name asc, sku asc
        limit 500`,
      [tenantId],
    );
    return rows.map((row) => ({
      id: String(row["id"]),
      sku: String(row["sku"]),
      name: String(row["name"]),
      unit: String(row["unit"]),
    }));
  }

  async getDefaultCarrier(tenantId: string): Promise<Carrier | null> {
    const { rows } = await this.db.query(
      `select * from mdm.carrier where tenant_id = $1 and active = true order by created_at asc limit 1`,
      [tenantId],
    );
    return rows[0] ? mapCarrier(rows[0]) : null;
  }

  async getItemBySku(tenantId: string, sku: string): Promise<Item | null> {
    const { rows } = await this.db.query(
      `select * from mdm.item where tenant_id = $1 and sku = $2 limit 1`,
      [tenantId, sku],
    );
    return rows[0] ? mapItem(rows[0]) : null;
  }

  async getItem(tenantId: string, id: string): Promise<Item | null> {
    const { rows } = await this.db.query(`select * from mdm.item where tenant_id = $1 and id = $2`, [
      tenantId,
      id,
    ]);
    return rows[0] ? mapItem(rows[0]) : null;
  }

  async getItemAsOf(tenantId: string, id: string, asOf: string): Promise<Item | null> {
    const { rows } = await this.db.query(
      `select * from mdm.item_version
        where tenant_id = $1 and item_id = $2
          and effective_from <= $3::date
          and (effective_to is null or $3::date < effective_to)
        order by effective_from desc, version desc
        limit 1`,
      [tenantId, id, asOf],
    );
    return rows[0] ? mapItemVersion(rows[0]) : null;
  }

  async createItem(
    tenantId: string,
    input: CreateItemInput,
    effectiveDate: string,
  ): Promise<Item> {
    const id = randomUUID();
    const { rows } = await this.db.query(
      `insert into mdm.item
         (id, tenant_id, sku, name, unit, weight_kg, volume_m3, batch_tracked,
          expiry_tracked, dangerous_goods, hazard_class, un_number)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       returning *`,
      [
        id,
        tenantId,
        input.sku,
        input.name,
        input.unit ?? "PCS",
        input.weightKg ?? 0,
        input.volumeM3 ?? 0,
        input.batchTracked ?? false,
        input.expiryTracked ?? false,
        input.dangerousGoods ?? false,
        input.hazardClass ?? null,
        input.unNumber ?? null,
      ],
    );
    const item = mapItem(rows[0]!);
    await this.insertItemVersion(tenantId, id, 1, item, effectiveDate);
    return item;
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

  async createCustomer(
    tenantId: string,
    input: CreateCustomerInput,
    code: string,
    effectiveDate: string,
  ): Promise<Customer> {
    const id = randomUUID();
    const { rows } = await this.db.query(
      `insert into mdm.customer
         (id, tenant_id, code, name, contact_name, contact_phone, email, city)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning *`,
      [
        id,
        tenantId,
        code,
        input.name,
        input.contactName ?? null,
        input.contactPhone ?? null,
        input.email ?? null,
        input.city ?? null,
      ],
    );
    const customer = mapCustomer(rows[0]!);
    await this.insertCustomerVersion(tenantId, id, 1, customer, effectiveDate);
    return customer;
  }

  async updateCustomer(
    tenantId: string,
    id: string,
    input: UpdateCustomerInput,
    effectiveDate: string = new Date().toISOString().slice(0, 10),
  ): Promise<Customer | null> {
    const existingRow = await this.lockCustomerRow(tenantId, id);
    if (!existingRow) return null;
    const existing = mapCustomer(existingRow);
    const row = await this.update("customer", tenantId, id, input, CUSTOMER_COLUMNS);
    if (!row) return null;
    const updated = mapCustomer(row);
    const changed =
      existing.code !== updated.code ||
      existing.name !== updated.name ||
      existing.contactName !== updated.contactName ||
      existing.contactPhone !== updated.contactPhone ||
      existing.email !== updated.email ||
      existing.city !== updated.city;
    if (changed) await this.syncCustomerVersion(tenantId, updated, effectiveDate);
    return updated;
  }

  async updateWarehouse(
    tenantId: string,
    id: string,
    input: UpdateWarehouseInput,
    effectiveDate: string = new Date().toISOString().slice(0, 10),
  ): Promise<Warehouse | null> {
    const existingRow = await this.lockWarehouseRow(tenantId, id);
    if (!existingRow) return null;
    const existing = mapWarehouse(existingRow);
    const row = await this.update("warehouse", tenantId, id, input, WAREHOUSE_COLUMNS);
    if (!row) return null;
    const updated = mapWarehouse(row);
    const changed =
      existing.code !== updated.code ||
      existing.name !== updated.name ||
      existing.city !== updated.city ||
      existing.address !== updated.address ||
      existing.active !== updated.active;
    if (changed) await this.syncWarehouseVersion(tenantId, updated, effectiveDate);
    return updated;
  }

  async updateCarrier(
    tenantId: string,
    id: string,
    input: UpdateCarrierInput,
  ): Promise<Carrier | null> {
    const row = await this.update("carrier", tenantId, id, input, CARRIER_COLUMNS);
    return row ? mapCarrier(row) : null;
  }

  async updateItem(
    tenantId: string,
    id: string,
    input: UpdateItemInput,
    effectiveDate: string = new Date().toISOString().slice(0, 10),
  ): Promise<Item | null> {
    const existingRow = await this.lockItemRow(tenantId, id);
    if (!existingRow) return null;
    const existing = mapItem(existingRow);
    const dangerousGoods = input.dangerousGoods ?? existing.dangerousGoods ?? false;
    const hazardClass =
      input.hazardClass !== undefined ? input.hazardClass : existing.hazardClass ?? null;
    const unNumber = input.unNumber !== undefined ? input.unNumber : existing.unNumber ?? null;
    if (dangerousGoods && (!hazardClass || !unNumber)) {
      throw new AppError(
        "VALIDATION_FAILED",
        "hazardClass and unNumber are required when dangerousGoods is true",
      );
    }
    const row = await this.update("item", tenantId, id, input, ITEM_COLUMNS);
    if (!row) return null;
    const updated = mapItem(row);
    const changed =
      existing.sku !== updated.sku ||
      existing.name !== updated.name ||
      existing.unit !== updated.unit ||
      existing.weightKg !== updated.weightKg ||
      existing.volumeM3 !== updated.volumeM3 ||
      existing.batchTracked !== updated.batchTracked ||
      existing.expiryTracked !== updated.expiryTracked ||
      (existing.dangerousGoods ?? false) !== (updated.dangerousGoods ?? false) ||
      (existing.hazardClass ?? null) !== (updated.hazardClass ?? null) ||
      (existing.unNumber ?? null) !== (updated.unNumber ?? null);
    if (changed) await this.syncItemVersion(tenantId, updated, effectiveDate);
    return updated;
  }

  async archiveCustomer(tenantId: string, id: string): Promise<Customer | null> {
    const row = await this.archive("customer", tenantId, id);
    return row ? mapCustomer(row) : null;
  }

  async archiveWarehouse(
    tenantId: string,
    id: string,
    effectiveDate: string = new Date().toISOString().slice(0, 10),
  ): Promise<Warehouse | null> {
    const existingRow = await this.lockWarehouseRow(tenantId, id);
    if (!existingRow) return null;
    const existing = mapWarehouse(existingRow);
    const row = await this.archive("warehouse", tenantId, id);
    if (!row) return null;
    const updated = mapWarehouse(row);
    const changed =
      existing.code !== updated.code ||
      existing.name !== updated.name ||
      existing.city !== updated.city ||
      existing.address !== updated.address ||
      existing.active !== updated.active;
    if (changed) await this.syncWarehouseVersion(tenantId, updated, effectiveDate);
    return updated;
  }

  async archiveCarrier(tenantId: string, id: string): Promise<Carrier | null> {
    const row = await this.archive("carrier", tenantId, id);
    return row ? mapCarrier(row) : null;
  }

  async archiveItem(tenantId: string, id: string): Promise<Item | null> {
    const row = await this.archive("item", tenantId, id);
    return row ? mapItem(row) : null;
  }

  async createChangeRequest(
    tenantId: string,
    input: CreateChangeRequestInput,
    proposedBy: string,
  ): Promise<ChangeRequest> {
    const id = randomUUID();
    const { rows } = await this.db.query(
      `insert into mdm.change_request
         (id, tenant_id, entity_type, entity_id, changes, proposed_by)
       values ($1, $2, $3, $4, $5::jsonb, $6)
       returning *`,
      [id, tenantId, input.entityType, input.entityId, JSON.stringify(input.changes), proposedBy],
    );
    return mapChangeRequest(rows[0]!);
  }

  async listChangeRequests(
    tenantId: string,
    status?: ChangeRequestStatus,
  ): Promise<ChangeRequest[]> {
    const { rows } = await this.db.query(
      `select * from mdm.change_request
        where tenant_id = $1 and ($2::text is null or status = $2)
        order by created_at desc, id desc`,
      [tenantId, status ?? null],
    );
    return rows.map(mapChangeRequest);
  }

  async getChangeRequestForUpdate(
    tenantId: string,
    id: string,
  ): Promise<ChangeRequest | null> {
    const { rows } = await this.db.query(
      `select * from mdm.change_request
        where tenant_id = $1 and id = $2
        for update`,
      [tenantId, id],
    );
    return rows[0] ? mapChangeRequest(rows[0]) : null;
  }

  async approveChangeRequest(
    tenantId: string,
    id: string,
    reviewedBy: string,
  ): Promise<ChangeRequest | null> {
    const { rows } = await this.db.query(
      `update mdm.change_request
          set status = 'APPROVED', reviewed_by = $3, reviewed_at = now(), review_note = null
        where tenant_id = $1 and id = $2 and status = 'PENDING'
        returning *`,
      [tenantId, id, reviewedBy],
    );
    return rows[0] ? mapChangeRequest(rows[0]) : null;
  }

  async rejectChangeRequest(
    tenantId: string,
    id: string,
    reviewedBy: string,
    note: string | null,
  ): Promise<ChangeRequest | null> {
    const { rows } = await this.db.query(
      `update mdm.change_request
          set status = 'REJECTED', reviewed_by = $3, reviewed_at = now(), review_note = $4
        where tenant_id = $1 and id = $2 and status = 'PENDING'
        returning *`,
      [tenantId, id, reviewedBy, note],
    );
    return rows[0] ? mapChangeRequest(rows[0]) : null;
  }

  async lockDriver(tenantId: string, driverId: string): Promise<Driver | null> {
    const { rows } = await this.db.query(
      `select * from mdm.driver where tenant_id = $1 and id = $2 for update`,
      [tenantId, driverId],
    );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async listDriverSchedules(
    tenantId: string,
    query: DriverScheduleFilters,
  ): Promise<DriverSchedule[]> {
    const { rows } = await this.db.query(
      `select * from mdm.driver_schedule
        where tenant_id = $1
          and ($2::uuid is null or driver_id = $2)
          and ($3::timestamptz is null or ends_at > $3)
          and ($4::timestamptz is null or starts_at < $4)
        order by driver_id asc, starts_at asc, id asc`,
      [tenantId, query.driverId ?? null, query.from ?? null, query.to ?? null],
    );
    return rows.map(mapDriverSchedule);
  }

  async getDriverSchedule(tenantId: string, id: string): Promise<DriverSchedule | null> {
    const { rows } = await this.db.query(
      `select * from mdm.driver_schedule where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    return rows[0] ? mapDriverSchedule(rows[0]) : null;
  }

  async hasDriverScheduleOverlap(
    tenantId: string,
    driverId: string,
    startsAt: string,
    endsAt: string,
    excludeId?: string,
  ): Promise<boolean> {
    const { rows } = await this.db.query(
      `select exists(
         select 1 from mdm.driver_schedule
          where tenant_id = $1 and driver_id = $2
            and starts_at < $4::timestamptz
            and ends_at > $3::timestamptz
            and ($5::uuid is null or id <> $5)
       ) as overlaps`,
      [tenantId, driverId, startsAt, endsAt, excludeId ?? null],
    );
    return Boolean(rows[0]?.["overlaps"]);
  }

  async createDriverSchedule(
    tenantId: string,
    input: CreateDriverScheduleInput,
    createdBy: string,
  ): Promise<DriverSchedule> {
    const id = randomUUID();
    const { rows } = await this.db.query(
      `insert into mdm.driver_schedule
         (id, tenant_id, driver_id, starts_at, ends_at, note, created_by)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning *`,
      [id, tenantId, input.driverId, input.startsAt, input.endsAt, input.note ?? null, createdBy],
    );
    return mapDriverSchedule(rows[0]!);
  }

  async updateDriverSchedule(
    tenantId: string,
    id: string,
    fields: { startsAt: string; endsAt: string; note: string | null },
  ): Promise<DriverSchedule | null> {
    const { rows } = await this.db.query(
      `update mdm.driver_schedule
          set starts_at = $3, ends_at = $4, note = $5, updated_at = now()
        where tenant_id = $1 and id = $2
        returning *`,
      [tenantId, id, fields.startsAt, fields.endsAt, fields.note],
    );
    return rows[0] ? mapDriverSchedule(rows[0]) : null;
  }

  async deleteDriverSchedule(tenantId: string, id: string): Promise<DriverSchedule | null> {
    const { rows } = await this.db.query(
      `delete from mdm.driver_schedule where tenant_id = $1 and id = $2 returning *`,
      [tenantId, id],
    );
    return rows[0] ? mapDriverSchedule(rows[0]) : null;
  }

  private async lockCustomerRow(
    tenantId: string,
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const { rows } = await this.db.query(
      `select * from mdm.customer where tenant_id = $1 and id = $2 for update`,
      [tenantId, id],
    );
    return rows[0] ?? null;
  }

  private async lockOpenCustomerVersion(
    tenantId: string,
    customerId: string,
  ): Promise<Record<string, unknown> | null> {
    const { rows } = await this.db.query(
      `select * from mdm.customer_version
        where tenant_id = $1 and customer_id = $2 and effective_to is null
        order by effective_from desc, version desc
        limit 1
        for update`,
      [tenantId, customerId],
    );
    return rows[0] ?? null;
  }

  private async insertCustomerVersion(
    tenantId: string,
    customerId: string,
    version: number,
    customer: Customer,
    effectiveFrom: string,
  ): Promise<void> {
    await this.db.query(
      `insert into mdm.customer_version
         (id, tenant_id, customer_id, version, code, name, contact_name,
          contact_phone, email, city, effective_from, effective_to)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, null)`,
      [
        randomUUID(),
        tenantId,
        customerId,
        version,
        customer.code,
        customer.name,
        customer.contactName,
        customer.contactPhone,
        customer.email,
        customer.city,
        effectiveFrom,
      ],
    );
  }

  private async syncCustomerVersion(
    tenantId: string,
    customer: Customer,
    effectiveDate: string,
  ): Promise<void> {
    const current = await this.lockOpenCustomerVersion(tenantId, customer.id);
    if (!current) {
      const { rows } = await this.db.query(
        `select coalesce(max(version), 0)::int as max_version
           from mdm.customer_version
          where tenant_id = $1 and customer_id = $2`,
        [tenantId, customer.id],
      );
      const nextVersion = Number(rows[0]?.["max_version"] ?? 0) + 1;
      await this.insertCustomerVersion(tenantId, customer.id, nextVersion, customer, effectiveDate);
      return;
    }
    const currentFrom = dateOnly(current["effective_from"]) ?? "";
    if (effectiveDate <= currentFrom) {
      await this.db.query(
        `update mdm.customer_version
            set code = $3, name = $4, contact_name = $5, contact_phone = $6,
                email = $7, city = $8
          where tenant_id = $1 and id = $2`,
        [
          tenantId,
          String(current["id"]),
          customer.code,
          customer.name,
          customer.contactName,
          customer.contactPhone,
          customer.email,
          customer.city,
        ],
      );
      return;
    }
    await this.db.query(
      `update mdm.customer_version set effective_to = $3::date
        where tenant_id = $1 and id = $2`,
      [tenantId, String(current["id"]), effectiveDate],
    );
    await this.insertCustomerVersion(
      tenantId,
      customer.id,
      Number(current["version"]) + 1,
      customer,
      effectiveDate,
    );
  }

  private async lockItemRow(
    tenantId: string,
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const { rows } = await this.db.query(
      `select * from mdm.item where tenant_id = $1 and id = $2 for update`,
      [tenantId, id],
    );
    return rows[0] ?? null;
  }

  private async lockOpenItemVersion(
    tenantId: string,
    itemId: string,
  ): Promise<Record<string, unknown> | null> {
    const { rows } = await this.db.query(
      `select * from mdm.item_version
        where tenant_id = $1 and item_id = $2 and effective_to is null
        order by effective_from desc, version desc
        limit 1
        for update`,
      [tenantId, itemId],
    );
    return rows[0] ?? null;
  }

  private async insertItemVersion(
    tenantId: string,
    itemId: string,
    version: number,
    item: Item,
    effectiveFrom: string,
  ): Promise<void> {
    await this.db.query(
      `insert into mdm.item_version
         (id, tenant_id, item_id, version, sku, name, unit, weight_kg, volume_m3,
          batch_tracked, expiry_tracked, dangerous_goods, hazard_class, un_number,
          effective_from, effective_to)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               $15::date, null)`,
      [
        randomUUID(),
        tenantId,
        itemId,
        version,
        item.sku,
        item.name,
        item.unit,
        item.weightKg,
        item.volumeM3,
        item.batchTracked,
        item.expiryTracked,
        item.dangerousGoods ?? false,
        item.hazardClass ?? null,
        item.unNumber ?? null,
        effectiveFrom,
      ],
    );
  }

  private async syncItemVersion(
    tenantId: string,
    item: Item,
    effectiveDate: string,
  ): Promise<void> {
    const current = await this.lockOpenItemVersion(tenantId, item.id);
    if (!current) {
      const { rows } = await this.db.query(
        `select coalesce(max(version), 0)::int as max_version
           from mdm.item_version
          where tenant_id = $1 and item_id = $2`,
        [tenantId, item.id],
      );
      const nextVersion = Number(rows[0]?.["max_version"] ?? 0) + 1;
      await this.insertItemVersion(tenantId, item.id, nextVersion, item, effectiveDate);
      return;
    }
    const currentFrom = dateOnly(current["effective_from"]) ?? "";
    if (effectiveDate <= currentFrom) {
      await this.db.query(
        `update mdm.item_version
            set sku = $3, name = $4, unit = $5, weight_kg = $6, volume_m3 = $7,
                batch_tracked = $8, expiry_tracked = $9, dangerous_goods = $10,
                hazard_class = $11, un_number = $12
          where tenant_id = $1 and id = $2`,
        [
          tenantId,
          String(current["id"]),
          item.sku,
          item.name,
          item.unit,
          item.weightKg,
          item.volumeM3,
          item.batchTracked,
          item.expiryTracked,
          item.dangerousGoods ?? false,
          item.hazardClass ?? null,
          item.unNumber ?? null,
        ],
      );
      return;
    }
    await this.db.query(
      `update mdm.item_version set effective_to = $3::date
        where tenant_id = $1 and id = $2`,
      [tenantId, String(current["id"]), effectiveDate],
    );
    await this.insertItemVersion(
      tenantId,
      item.id,
      Number(current["version"]) + 1,
      item,
      effectiveDate,
    );
  }

  private async lockWarehouseRow(
    tenantId: string,
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const { rows } = await this.db.query(
      `select * from mdm.warehouse where tenant_id = $1 and id = $2 for update`,
      [tenantId, id],
    );
    return rows[0] ?? null;
  }

  private async lockOpenWarehouseVersion(
    tenantId: string,
    warehouseId: string,
  ): Promise<Record<string, unknown> | null> {
    const { rows } = await this.db.query(
      `select * from mdm.warehouse_version
        where tenant_id = $1 and warehouse_id = $2 and effective_to is null
        order by effective_from desc, version desc
        limit 1
        for update`,
      [tenantId, warehouseId],
    );
    return rows[0] ?? null;
  }

  private async insertWarehouseVersion(
    tenantId: string,
    warehouseId: string,
    version: number,
    warehouse: Warehouse,
    effectiveFrom: string,
  ): Promise<void> {
    await this.db.query(
      `insert into mdm.warehouse_version
         (id, tenant_id, warehouse_id, version, code, name, city, address, active,
          effective_from, effective_to)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, null)`,
      [
        randomUUID(),
        tenantId,
        warehouseId,
        version,
        warehouse.code,
        warehouse.name,
        warehouse.city,
        warehouse.address,
        warehouse.active,
        effectiveFrom,
      ],
    );
  }

  private async syncWarehouseVersion(
    tenantId: string,
    warehouse: Warehouse,
    effectiveDate: string,
  ): Promise<void> {
    const current = await this.lockOpenWarehouseVersion(tenantId, warehouse.id);
    if (!current) {
      const { rows } = await this.db.query(
        `select coalesce(max(version), 0)::int as max_version
           from mdm.warehouse_version
          where tenant_id = $1 and warehouse_id = $2`,
        [tenantId, warehouse.id],
      );
      const nextVersion = Number(rows[0]?.["max_version"] ?? 0) + 1;
      await this.insertWarehouseVersion(
        tenantId,
        warehouse.id,
        nextVersion,
        warehouse,
        effectiveDate,
      );
      return;
    }
    const currentFrom = dateOnly(current["effective_from"]) ?? "";
    if (effectiveDate <= currentFrom) {
      await this.db.query(
        `update mdm.warehouse_version
            set code = $3, name = $4, city = $5, address = $6, active = $7
          where tenant_id = $1 and id = $2`,
        [
          tenantId,
          String(current["id"]),
          warehouse.code,
          warehouse.name,
          warehouse.city,
          warehouse.address,
          warehouse.active,
        ],
      );
      return;
    }
    await this.db.query(
      `update mdm.warehouse_version set effective_to = $3::date
        where tenant_id = $1 and id = $2`,
      [tenantId, String(current["id"]), effectiveDate],
    );
    await this.insertWarehouseVersion(
      tenantId,
      warehouse.id,
      Number(current["version"]) + 1,
      warehouse,
      effectiveDate,
    );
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
