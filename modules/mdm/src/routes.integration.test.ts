import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuditPort, MdmPort, ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { mdmModule } from "./module.ts";
import { registerMdmRoutes } from "./routes.ts";

type AuditRecord = Parameters<AuditPort["record"]>[0];

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("mdm update and archive routes", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const actorId = randomUUID();
  const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
  const principal: Principal = {
    userId: actorId,
    tenantId,
    username: "mdm-test",
    roles: ["admin"],
    permissions: ["mdm:read", "mdm:write"],
  };

  let pool: Pool;
  let app: FastifyInstance;
  let auditRecords: AuditRecord[];
  let files: Map<string, string>;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  beforeEach(async () => {
    auditRecords = [];
    files = new Map();
    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      const customerHeader = request.headers["x-test-customer-id"];
      const rolesHeader = request.headers["x-test-roles"];
      request.principal = {
        ...principal,
        ...(typeof customerHeader === "string" ? { customerId: customerHeader } : {}),
        ...(typeof rolesHeader === "string"
          ? { roles: rolesHeader.split(",") as Principal["roles"] }
          : {}),
      };
    });
    app.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { statusCode?: number };
      if (error instanceof AppError) {
        reply.status(error.status).send({
          error: { code: error.code, message: error.message, details: error.details },
        });
        return;
      }
      const status = error.statusCode ?? 500;
      reply.status(status).send({
        error: {
          code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL",
          message: error.message,
        },
      });
    });
    const ctx = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: false,
      },
      ports: {
        audit: {
          record: async (input: AuditRecord) => {
            auditRecords.push(input);
          },
        },
        files: {
          get: async (fileTenant: string, fileId: string) => {
            if (files.get(fileId) !== fileTenant) return null;
            return {
              meta: {
                id: fileId,
                filename: "test.png",
                contentType: "image/png",
                sizeBytes: 1,
                createdAt: new Date().toISOString(),
              },
              data: new Uint8Array([1]),
            };
          },
          save: async () => {
            throw new Error("not used in mdm tests");
          },
        },
      },
    } as unknown as ModuleContext;
    registerMdmRoutes(app, ctx);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    for (const cleanupTenant of [tenantId, otherTenantId]) {
      for (const table of [
        "address",
        "driver",
        "holiday",
        "item_attachment",
        "item_package",
        "customer_contact",
        "vehicle_type",
        "carrier_qualification",
        "carrier_contract",
        "carrier_rate",
        "service_area",
        "customer",
        "warehouse",
        "carrier",
        "item",
      ]) {
        await pool.query(`delete from mdm.${table} where tenant_id = $1`, [cleanupTenant]);
      }
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  async function seedCustomer(
    overrides: {
      tenant?: string;
      code?: string;
      name?: string;
      email?: string | null;
      contactName?: string | null;
      contactPhone?: string | null;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.customer
         (id, tenant_id, code, name, email, contact_name, contact_phone, city)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        overrides.tenant ?? tenantId,
        overrides.code ?? `CUS-${id.slice(0, 8)}`,
        overrides.name ?? "Customer",
        overrides.email === undefined ? null : overrides.email,
        overrides.contactName === undefined ? null : overrides.contactName,
        overrides.contactPhone === undefined ? null : overrides.contactPhone,
        "Shanghai",
      ],
    );
    return id;
  }

  async function seedWarehouse(forTenant: string = tenantId): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.warehouse (id, tenant_id, code, name, city, address)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, forTenant, `WH-${id.slice(0, 8)}`, "Main", "Shanghai", "1 Road"],
    );
    return id;
  }

  async function seedCarrier(forTenant: string = tenantId): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.carrier (id, tenant_id, code, name, service_level)
       values ($1, $2, $3, $4, $5)`,
      [id, forTenant, `CAR-${id.slice(0, 8)}`, "Fast", "STANDARD"],
    );
    return id;
  }

  async function seedItem(forTenant: string = tenantId): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.item (id, tenant_id, sku, name, unit, weight_kg, volume_m3)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, forTenant, `SKU-${id.slice(0, 8)}`, "Box", "PCS", 1, 0.1],
    );
    return id;
  }

  async function seedCarrierRate(
    carrierId: string,
    overrides: {
      originCity?: string;
      destinationCity?: string;
      serviceLevel?: string;
      transitDays?: number;
      amount?: number;
      validFrom?: string | null;
      validTo?: string | null;
      active?: boolean;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.carrier_rate
         (id, tenant_id, carrier_id, origin_city, destination_city, service_level,
          transit_days, amount, currency, valid_from, valid_to, active)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'CNY', $9, $10, $11)`,
      [
        id,
        tenantId,
        carrierId,
        overrides.originCity ?? "Shanghai",
        overrides.destinationCity ?? "Beijing",
        overrides.serviceLevel ?? "STANDARD",
        overrides.transitDays ?? 3,
        overrides.amount ?? 10000,
        overrides.validFrom === undefined ? "2026-01-01" : overrides.validFrom,
        overrides.validTo === undefined ? "2026-12-31" : overrides.validTo,
        overrides.active ?? true,
      ],
    );
    return id;
  }

  async function seedCarrierContract(
    carrierId: string,
    overrides: {
      tenant?: string;
      contractNo?: string;
      validFrom?: string;
      validTo?: string;
      notes?: string | null;
      archivedAt?: Date | null;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.carrier_contract
         (id, tenant_id, carrier_id, contract_no, valid_from, valid_to, notes, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        overrides.tenant ?? tenantId,
        carrierId,
        overrides.contractNo ?? `CT-${id.slice(0, 8)}`,
        overrides.validFrom ?? "2026-01-01",
        overrides.validTo ?? "2026-12-31",
        overrides.notes === undefined ? null : overrides.notes,
        overrides.archivedAt ?? null,
      ],
    );
    return id;
  }

  async function seedAddress(
    ownerType: "customer" | "warehouse",
    ownerId: string,
    overrides: {
      tenant?: string;
      label?: string;
      line1?: string;
      line2?: string | null;
      city?: string;
      postalCode?: string | null;
      country?: string;
      latitude?: number | null;
      longitude?: number | null;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.address
         (id, tenant_id, owner_type, owner_id, label, line1, line2, city, postal_code,
          country, latitude, longitude)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        overrides.tenant ?? tenantId,
        ownerType,
        ownerId,
        overrides.label ?? "HQ",
        overrides.line1 ?? "1 Road",
        overrides.line2 === undefined ? null : overrides.line2,
        overrides.city ?? "Shanghai",
        overrides.postalCode === undefined ? null : overrides.postalCode,
        overrides.country ?? "CN",
        overrides.latitude === undefined ? null : overrides.latitude,
        overrides.longitude === undefined ? null : overrides.longitude,
      ],
    );
    return id;
  }

  async function seedVehicleType(
    overrides: {
      code?: string;
      name?: string;
      maxWeightKg?: number;
      maxVolumeM3?: number;
      active?: boolean;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.vehicle_type
         (id, tenant_id, code, name, max_weight_kg, max_volume_m3, active)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        overrides.code ?? `VT-${id.slice(0, 8)}`,
        overrides.name ?? "Van",
        overrides.maxWeightKg ?? 1500,
        overrides.maxVolumeM3 ?? 8.5,
        overrides.active ?? true,
      ],
    );
    return id;
  }

  async function seedDriver(
    overrides: {
      code?: string;
      name?: string;
      phone?: string | null;
      licenseNo?: string;
      licenseExpiresOn?: string;
      active?: boolean;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.driver
         (id, tenant_id, code, name, phone, license_no, license_expires_on, active)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        overrides.code ?? `DRV-${id.slice(0, 8)}`,
        overrides.name ?? "Li Wei",
        overrides.phone === undefined ? null : overrides.phone,
        overrides.licenseNo ?? `DL-${id.slice(0, 8)}`,
        overrides.licenseExpiresOn ?? "2026-12-31",
        overrides.active ?? true,
      ],
    );
    return id;
  }

  async function seedItemPackage(
    itemId: string,
    overrides: {
      unit?: string;
      factor?: number;
      barcode?: string | null;
      isDefault?: boolean;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.item_package
         (id, tenant_id, item_id, unit, factor, barcode, is_default)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        itemId,
        overrides.unit ?? "BOX",
        overrides.factor ?? 12,
        overrides.barcode === undefined ? null : overrides.barcode,
        overrides.isDefault ?? false,
      ],
    );
    return id;
  }

  async function seedCarrierQualification(
    carrierId: string,
    overrides: {
      type?: "LICENSE" | "INSURANCE" | "CERTIFICATE";
      referenceNo?: string;
      validFrom?: string;
      validTo?: string;
      notes?: string | null;
      archivedAt?: Date | null;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.carrier_qualification
         (id, tenant_id, carrier_id, type, reference_no, valid_from, valid_to, notes, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        tenantId,
        carrierId,
        overrides.type ?? "LICENSE",
        overrides.referenceNo ?? `REF-${id.slice(0, 8)}`,
        overrides.validFrom ?? "2026-01-01",
        overrides.validTo ?? "2026-12-31",
        overrides.notes === undefined ? null : overrides.notes,
        overrides.archivedAt ?? null,
      ],
    );
    return id;
  }

  async function seedCustomerContact(
    customerId: string,
    overrides: {
      name?: string;
      email?: string | null;
      phone?: string | null;
      title?: string | null;
      isPrimary?: boolean;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.customer_contact
         (id, tenant_id, customer_id, name, email, phone, title, is_primary)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        customerId,
        overrides.name ?? "Wang Fang",
        overrides.email === undefined ? null : overrides.email,
        overrides.phone === undefined ? null : overrides.phone,
        overrides.title === undefined ? null : overrides.title,
        overrides.isPrimary ?? false,
      ],
    );
    return id;
  }

  async function customerContactFields(
    customerId: string,
  ): Promise<{ contact_name: string | null; contact_phone: string | null }> {
    const { rows } = await pool.query(
      `select contact_name, contact_phone from mdm.customer where id = $1`,
      [customerId],
    );
    return rows[0] as { contact_name: string | null; contact_phone: string | null };
  }

  async function seedServiceArea(
    carrierId: string,
    overrides: {
      city?: string;
      region?: string;
      radiusKm?: number;
      active?: boolean;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.service_area
         (id, tenant_id, carrier_id, city, region, radius_km, active)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        carrierId,
        overrides.city ?? "Shanghai",
        overrides.region ?? "Pudong",
        overrides.radiusKm ?? 15,
        overrides.active ?? true,
      ],
    );
    return id;
  }

  async function seedHoliday(
    overrides: {
      tenant?: string;
      region?: string;
      date?: string;
      name?: string;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.holiday (id, tenant_id, region, date, name)
       values ($1, $2, $3, $4, $5)`,
      [
        id,
        overrides.tenant ?? tenantId,
        overrides.region ?? "CN",
        overrides.date ?? "2026-10-01",
        overrides.name ?? "National Day",
      ],
    );
    return id;
  }

  function seedFile(fileTenant: string = tenantId): string {
    const fileId = randomUUID();
    files.set(fileId, fileTenant);
    return fileId;
  }

  async function seedItemAttachment(
    itemId: string,
    fileId: string,
    overrides: { kind?: "IMAGE" | "SPEC" | "OTHER" } = {},
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `insert into mdm.item_attachment (id, tenant_id, item_id, file_id, kind)
       values ($1, $2, $3, $4, $5)`,
      [id, tenantId, itemId, fileId, overrides.kind ?? "OTHER"],
    );
    return id;
  }

  it("updates a customer and records an audit entry", async () => {
    const id = await seedCustomer({ name: "Old name" });
    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: { name: "New name", contactName: null },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id, name: "New name", contactName: null });
    expect(auditRecords).toHaveLength(1);
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "customer.update",
      entity: "customer",
      entityId: id,
    });
  });

  it("updates warehouses, carriers and items", async () => {
    const warehouseId = await seedWarehouse();
    const carrierId = await seedCarrier();
    const itemId = await seedItem();

    const warehouse = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/warehouses/${warehouseId}`,
      payload: { name: "Renamed", address: null },
    });
    const carrier = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carriers/${carrierId}`,
      payload: { serviceLevel: "EXPRESS" },
    });
    const item = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { name: "Big box", weightKg: 2.5, volumeM3: 0.5, batchTracked: true },
    });

    expect(warehouse.statusCode).toBe(200);
    expect(warehouse.json()).toMatchObject({ id: warehouseId, name: "Renamed", address: null });
    expect(carrier.statusCode).toBe(200);
    expect(carrier.json()).toMatchObject({ id: carrierId, serviceLevel: "EXPRESS" });
    expect(item.statusCode).toBe(200);
    expect(item.json()).toMatchObject({
      id: itemId,
      name: "Big box",
      weightKg: 2.5,
      volumeM3: 0.5,
      batchTracked: true,
    });
    expect(auditRecords.map((record) => record.action)).toEqual([
      "warehouse.update",
      "carrier.update",
      "item.update",
    ]);
  });

  it("archives every entity without deleting the row", async () => {
    const customerId = await seedCustomer();
    const warehouseId = await seedWarehouse();
    const carrierId = await seedCarrier();
    const itemId = await seedItem();

    for (const [entity, id] of [
      ["customers", customerId],
      ["warehouses", warehouseId],
      ["carriers", carrierId],
      ["items", itemId],
    ] as const) {
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/mdm/${entity}/${id}/archive`,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ ok: true });
    }

    const customer = await pool.query(`select active from mdm.customer where id = $1`, [customerId]);
    const warehouse = await pool.query(`select active from mdm.warehouse where id = $1`, [warehouseId]);
    const carrier = await pool.query(`select active from mdm.carrier where id = $1`, [carrierId]);
    const item = await pool.query(`select active from mdm.item where id = $1`, [itemId]);
    expect(customer.rows[0]["active"]).toBe(false);
    expect(warehouse.rows[0]["active"]).toBe(false);
    expect(carrier.rows[0]["active"]).toBe(false);
    expect(item.rows[0]["active"]).toBe(false);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "customer.archive",
      "warehouse.archive",
      "carrier.archive",
      "item.archive",
    ]);
  });

  it("returns 404 for unknown ids", async () => {
    const unknown = randomUUID();
    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${unknown}`,
      payload: { name: "Nobody" },
    });
    const archive = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carriers/${unknown}/archive`,
    });

    expect(patch.statusCode).toBe(404);
    expect(patch.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(archive.statusCode).toBe(404);
    expect(archive.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(auditRecords).toHaveLength(0);
  });

  it("rejects invalid bodies and path ids", async () => {
    const id = await seedCustomer();
    const empty = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${id}`,
      payload: {},
    });
    const unknownField = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${id}`,
      payload: { active: false },
    });
    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/customers/not-a-uuid",
      payload: { name: "Nobody" },
    });

    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
    expect(unknownField.statusCode).toBe(400);
    expect(badId.statusCode).toBe(400);
  });

  it("returns 409 when an updated code or sku already exists", async () => {
    const first = await seedCustomer({ code: "CUS-DUP" });
    const second = await seedCustomer();
    const customer = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${second}`,
      payload: { code: "CUS-DUP" },
    });

    expect(customer.statusCode).toBe(409);
    expect(customer.json()).toMatchObject({ error: { code: "CONFLICT" } });
    expect(first).not.toBe(second);
  });

  it("creates a carrier rate and records an audit entry", async () => {
    const carrierId = await seedCarrier();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-rates",
      payload: {
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        serviceLevel: "EXPRESS",
        transitDays: 2,
        amount: { amount: 15000, currency: "CNY" },
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      carrierId,
      carrierName: "Fast",
      originCity: "Shanghai",
      destinationCity: "Beijing",
      serviceLevel: "EXPRESS",
      transitDays: 2,
      amount: { amount: 15000, currency: "CNY" },
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      active: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "carrier_rate.create",
      entity: "carrier_rate",
      entityId: response.json().id,
    });
  });

  it("lists carrier rates with lane, carrier, active and validity filters", async () => {
    const carrierA = await seedCarrier();
    const carrierB = await seedCarrier();
    const standard = await seedCarrierRate(carrierA);
    const express = await seedCarrierRate(carrierA, {
      serviceLevel: "EXPRESS",
      amount: 20000,
      active: false,
    });
    await seedCarrierRate(carrierB, {
      destinationCity: "Guangzhou",
      validFrom: "2025-01-01",
      validTo: "2025-12-31",
    });

    const lane = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-rates?originCity=shanghai&destinationCity=Beijing&active=true&validFrom=2026-06-01&validTo=2026-06-30",
    });
    expect(lane.statusCode).toBe(200);
    expect(lane.json()).toMatchObject({ page: 1, pageSize: 20, total: 1 });
    expect(lane.json().items).toHaveLength(1);
    expect(lane.json().items[0]).toMatchObject({ id: standard, carrierId: carrierA });

    const byCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carrier-rates?carrierId=${carrierA}&serviceLevel=EXPRESS`,
    });
    expect(byCarrier.statusCode).toBe(200);
    expect(byCarrier.json()).toMatchObject({ total: 1 });
    expect(byCarrier.json().items[0]).toMatchObject({ id: express, active: false });

    const paged = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-rates?page=1&pageSize=1",
    });
    expect(paged.statusCode).toBe(200);
    expect(paged.json()).toMatchObject({ page: 1, pageSize: 1, total: 3 });
    expect(paged.json().items).toHaveLength(1);
  });

  it("updates and archives a carrier rate", async () => {
    const carrierId = await seedCarrier();
    const rateId = await seedCarrierRate(carrierId);

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-rates/${rateId}`,
      payload: {
        serviceLevel: "EXPRESS",
        transitDays: 2,
        amount: { amount: 16000, currency: "CNY" },
        validTo: "2026-11-30",
      },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: rateId,
      serviceLevel: "EXPRESS",
      transitDays: 2,
      amount: { amount: 16000, currency: "CNY" },
      validTo: "2026-11-30",
    });

    const archive = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carrier-rates/${rateId}/archive`,
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json()).toEqual({ ok: true });

    const stored = await pool.query(`select active from mdm.carrier_rate where id = $1`, [rateId]);
    expect(stored.rows[0]["active"]).toBe(false);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "carrier_rate.update",
      "carrier_rate.archive",
    ]);
  });

  it("rejects invalid carrier rate requests", async () => {
    const carrierId = await seedCarrier();
    const rateId = await seedCarrierRate(carrierId);

    const unknownCarrier = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-rates",
      payload: {
        carrierId: randomUUID(),
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 10000, currency: "CNY" },
      },
    });
    expect(unknownCarrier.statusCode).toBe(404);

    const invertedValidity = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-rates",
      payload: {
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 10000, currency: "CNY" },
        validFrom: "2026-12-31",
        validTo: "2026-01-01",
      },
    });
    expect(invertedValidity.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-rates/${rateId}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownRate = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-rates/${randomUUID()}`,
      payload: { transitDays: 4 },
    });
    expect(unknownRate.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/carrier-rates/not-a-uuid",
      payload: { transitDays: 4 },
    });
    expect(badId.statusCode).toBe(400);
  });

  it("rejects rates for archived carriers", async () => {
    const carrierId = await seedCarrier();
    await pool.query(`update mdm.carrier set active = false where id = $1`, [carrierId]);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-rates",
      payload: {
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 10000, currency: "CNY" },
      },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: { code: "UNPROCESSABLE" } });
  });

  it("creates a carrier contract and records an audit entry", async () => {
    const carrierId = await seedCarrier();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId,
        contractNo: "CT-2026-001",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
        notes: "annual contract",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      carrierId,
      carrierName: "Fast",
      contractNo: "CT-2026-001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      notes: "annual contract",
      archivedAt: null,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "carrier_contract.create",
      entity: "carrier_contract",
      entityId: response.json().id,
    });
  });

  it("lists carrier contracts with carrier and active filters", async () => {
    const carrierA = await seedCarrier();
    const carrierB = await seedCarrier();
    const active = await seedCarrierContract(carrierA, { contractNo: "CT-A1" });
    const archived = await seedCarrierContract(carrierA, {
      contractNo: "CT-A2",
      archivedAt: new Date(),
    });
    await seedCarrierContract(carrierB, { contractNo: "CT-B1" });

    const all = await app.inject({ method: "GET", url: "/api/v1/mdm/carrier-contracts" });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(3);

    const byCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carrier-contracts?carrierId=${carrierA}`,
    });
    expect(byCarrier.statusCode).toBe(200);
    expect(byCarrier.json().items).toHaveLength(2);

    const onlyActive = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-contracts?active=true",
    });
    expect(onlyActive.statusCode).toBe(200);
    expect(onlyActive.json().items).toHaveLength(2);
    expect(onlyActive.json().items.map((item: { id: string }) => item.id)).toContain(active);

    const onlyArchived = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-contracts?active=false",
    });
    expect(onlyArchived.statusCode).toBe(200);
    expect(onlyArchived.json().items).toHaveLength(1);
    expect(onlyArchived.json().items[0]).toMatchObject({ id: archived });
  });

  it("archives a carrier contract without deleting it", async () => {
    const carrierId = await seedCarrier();
    const contractId = await seedCarrierContract(carrierId);

    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-contracts/${contractId}/archive`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select archived_at from mdm.carrier_contract where id = $1`,
      [contractId],
    );
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0]["archived_at"]).not.toBeNull();
    expect(auditRecords.map((record) => record.action)).toEqual(["carrier_contract.archive"]);

    const archived = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-contracts?active=false",
    });
    expect(archived.json().items[0]).toMatchObject({ id: contractId });
  });

  it("rejects invalid carrier contract requests", async () => {
    const carrierId = await seedCarrier();
    await seedCarrierContract(carrierId, { contractNo: "CT-DUP" });

    const unknownCarrier = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId: randomUUID(),
        contractNo: "CT-UNKNOWN",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(unknownCarrier.statusCode).toBe(404);

    const invertedValidity = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId,
        contractNo: "CT-BAD-DATES",
        validFrom: "2026-12-31",
        validTo: "2026-01-01",
      },
    });
    expect(invertedValidity.statusCode).toBe(400);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId,
        contractNo: "CT-DUP",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: { code: "CONFLICT" } });

    const unknownArchive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-contracts/${randomUUID()}/archive`,
    });
    expect(unknownArchive.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/carrier-contracts/not-a-uuid/archive",
    });
    expect(badId.statusCode).toBe(400);
  });

  it("isolates carrier contracts by tenant", async () => {
    const otherCarrier = await seedCarrier(otherTenantId);
    const otherContract = await seedCarrierContract(otherCarrier, {
      tenant: otherTenantId,
      contractNo: "CT-SHARED",
    });
    const carrierId = await seedCarrier();

    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/carrier-contracts" });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((item: { id: string }) => item.id)).not.toContain(otherContract);

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-contracts",
      payload: {
        carrierId,
        contractNo: "CT-SHARED",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(create.statusCode).toBe(201);

    const archive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-contracts/${otherContract}/archive`,
    });
    expect(archive.statusCode).toBe(404);

    const other = await pool.query(
      `select archived_at from mdm.carrier_contract where id = $1`,
      [otherContract],
    );
    expect(other.rows[0]["archived_at"]).toBeNull();
  });

  it("creates an address and records an audit entry", async () => {
    const customerId = await seedCustomer();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/addresses",
      payload: {
        ownerType: "customer",
        ownerId: customerId,
        label: "HQ",
        line1: "1 Road",
        line2: "Floor 3",
        city: "Shanghai",
        postalCode: "200000",
        country: "CN",
        latitude: 31.2304,
        longitude: 121.4737,
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      ownerType: "customer",
      ownerId: customerId,
      label: "HQ",
      line1: "1 Road",
      line2: "Floor 3",
      city: "Shanghai",
      postalCode: "200000",
      country: "CN",
      latitude: 31.2304,
      longitude: 121.4737,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "address.create",
      entity: "address",
      entityId: response.json().id,
    });
  });

  it("lists addresses with owner filters", async () => {
    const customerId = await seedCustomer();
    const warehouseId = await seedWarehouse();
    const hq = await seedAddress("customer", customerId, { label: "HQ" });
    const shipping = await seedAddress("customer", customerId, { label: "Shipping" });
    const warehouse = await seedAddress("warehouse", warehouseId, { label: "Main" });

    const all = await app.inject({ method: "GET", url: "/api/v1/mdm/addresses" });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(3);

    const customers = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/addresses?ownerType=customer",
    });
    expect(customers.statusCode).toBe(200);
    expect(customers.json().items.map((item: { id: string }) => item.id)).toEqual(
      expect.arrayContaining([hq, shipping]),
    );

    const byOwner = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/addresses?ownerId=${warehouseId}`,
    });
    expect(byOwner.statusCode).toBe(200);
    expect(byOwner.json().items).toHaveLength(1);
    expect(byOwner.json().items[0]).toMatchObject({ id: warehouse, ownerType: "warehouse" });
  });

  it("updates and deletes an address", async () => {
    const customerId = await seedCustomer();
    const addressId = await seedAddress("customer", customerId);

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/addresses/${addressId}`,
      payload: {
        label: "Office",
        line2: "Floor 2",
        city: "Suzhou",
        latitude: 31.3,
        longitude: 120.6,
      },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: addressId,
      label: "Office",
      line2: "Floor 2",
      city: "Suzhou",
      latitude: 31.3,
      longitude: 120.6,
    });

    const clear = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/addresses/${addressId}`,
      payload: { line2: null, latitude: null, longitude: null },
    });
    expect(clear.statusCode).toBe(200);
    expect(clear.json()).toMatchObject({ line2: null, latitude: null, longitude: null });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/addresses/${addressId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(`select count(*)::int as total from mdm.address where id = $1`, [
      addressId,
    ]);
    expect(stored.rows[0]["total"]).toBe(0);

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/addresses/${addressId}`,
    });
    expect(missing.statusCode).toBe(404);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "address.update",
      "address.update",
      "address.delete",
    ]);
  });

  it("rejects invalid address requests", async () => {
    const customerId = await seedCustomer();
    const warehouseId = await seedWarehouse();
    const existing = await seedAddress("customer", customerId, { label: "HQ" });
    const base = {
      ownerType: "customer",
      ownerId: customerId,
      label: "New",
      line1: "2 Road",
      city: "Shanghai",
      country: "CN",
    };

    const unknownOwner = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/addresses",
      payload: { ...base, ownerId: randomUUID() },
    });
    expect(unknownOwner.statusCode).toBe(404);

    const badLatitude = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/addresses",
      payload: { ...base, latitude: 91 },
    });
    expect(badLatitude.statusCode).toBe(400);

    const badLongitude = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/addresses",
      payload: { ...base, longitude: -181 },
    });
    expect(badLongitude.statusCode).toBe(400);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/addresses",
      payload: { ...base, label: "HQ" },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: { code: "CONFLICT" } });

    const sameLabelOtherOwner = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/addresses",
      payload: { ...base, ownerType: "warehouse", ownerId: warehouseId, label: "HQ" },
    });
    expect(sameLabelOtherOwner.statusCode).toBe(201);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/addresses/${existing}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownAddress = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/addresses/${randomUUID()}`,
      payload: { city: "Suzhou" },
    });
    expect(unknownAddress.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/addresses/not-a-uuid",
      payload: { city: "Suzhou" },
    });
    expect(badId.statusCode).toBe(400);
  });

  it("creates a vehicle type and records an audit entry", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/vehicle-types",
      payload: {
        code: "VAN",
        name: "Van",
        maxWeightKg: 1500,
        maxVolumeM3: 8.5,
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      code: "VAN",
      name: "Van",
      maxWeightKg: 1500,
      maxVolumeM3: 8.5,
      active: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "vehicle_type.create",
      entity: "vehicle_type",
      entityId: response.json().id,
    });
  });

  it("lists vehicle types with the active filter", async () => {
    const active = await seedVehicleType({ code: "VAN" });
    const archived = await seedVehicleType({ code: "TRUCK", active: false });

    const all = await app.inject({ method: "GET", url: "/api/v1/mdm/vehicle-types" });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(2);

    const onlyActive = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/vehicle-types?active=true",
    });
    expect(onlyActive.statusCode).toBe(200);
    expect(onlyActive.json().items).toHaveLength(1);
    expect(onlyActive.json().items[0]).toMatchObject({ id: active });

    const onlyArchived = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/vehicle-types?active=false",
    });
    expect(onlyArchived.statusCode).toBe(200);
    expect(onlyArchived.json().items[0]).toMatchObject({ id: archived });
  });

  it("updates and archives a vehicle type", async () => {
    const vehicleTypeId = await seedVehicleType({ code: "VAN" });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${vehicleTypeId}`,
      payload: { name: "Box truck", maxWeightKg: 3000, maxVolumeM3: 20 },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: vehicleTypeId,
      code: "VAN",
      name: "Box truck",
      maxWeightKg: 3000,
      maxVolumeM3: 20,
    });

    const archive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${vehicleTypeId}/archive`,
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json()).toEqual({ ok: true });

    const stored = await pool.query(`select active from mdm.vehicle_type where id = $1`, [
      vehicleTypeId,
    ]);
    expect(stored.rows[0]["active"]).toBe(false);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "vehicle_type.update",
      "vehicle_type.archive",
    ]);
  });

  it("rejects invalid vehicle type requests", async () => {
    const existing = await seedVehicleType({ code: "VAN" });

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/vehicle-types",
      payload: { code: "VAN", name: "Another van", maxWeightKg: 1000, maxVolumeM3: 5 },
    });
    expect(duplicate.statusCode).toBe(409);

    const zeroWeight = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/vehicle-types",
      payload: { code: "ZERO", name: "Zero", maxWeightKg: 0, maxVolumeM3: 5 },
    });
    expect(zeroWeight.statusCode).toBe(400);

    const negativeVolume = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${existing}`,
      payload: { maxVolumeM3: -1 },
    });
    expect(negativeVolume.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${existing}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/vehicle-types/${randomUUID()}/archive`,
    });
    expect(unknown.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/vehicle-types/not-a-uuid",
      payload: { name: "Nope" },
    });
    expect(badId.statusCode).toBe(400);
  });

  it("creates a driver and records an audit entry", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/drivers",
      payload: {
        code: "DRV-001",
        name: "Li Wei",
        phone: "13800000000",
        licenseNo: "DL-123456",
        licenseExpiresOn: "2026-12-31",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      code: "DRV-001",
      name: "Li Wei",
      phone: "13800000000",
      licenseNo: "DL-123456",
      licenseExpiresOn: "2026-12-31",
      active: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "driver.create",
      entity: "driver",
      entityId: response.json().id,
    });
  });

  it("lists drivers with active and expiring filters", async () => {
    const expiring = await seedDriver({
      code: "DRV-EXP",
      licenseExpiresOn: "2026-02-01",
    });
    await seedDriver({ code: "DRV-LATER", licenseExpiresOn: "2027-01-01" });
    const archived = await seedDriver({
      code: "DRV-ARCH",
      licenseExpiresOn: "2026-01-15",
      active: false,
    });

    const all = await app.inject({ method: "GET", url: "/api/v1/mdm/drivers" });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(3);

    const expiringSoon = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/drivers?active=true&expiringBefore=2026-03-01",
    });
    expect(expiringSoon.statusCode).toBe(200);
    expect(expiringSoon.json().items).toHaveLength(1);
    expect(expiringSoon.json().items[0]).toMatchObject({ id: expiring });

    const archivedOnly = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/drivers?active=false",
    });
    expect(archivedOnly.statusCode).toBe(200);
    expect(archivedOnly.json().items[0]).toMatchObject({ id: archived });
  });

  it("updates and archives a driver", async () => {
    const driverId = await seedDriver({ code: "DRV-001" });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/drivers/${driverId}`,
      payload: {
        name: "Li Wei updated",
        phone: "13900000000",
        licenseExpiresOn: "2027-06-30",
      },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: driverId,
      code: "DRV-001",
      name: "Li Wei updated",
      phone: "13900000000",
      licenseExpiresOn: "2027-06-30",
    });

    const archive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/drivers/${driverId}/archive`,
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json()).toEqual({ ok: true });

    const stored = await pool.query(`select active from mdm.driver where id = $1`, [driverId]);
    expect(stored.rows[0]["active"]).toBe(false);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "driver.update",
      "driver.archive",
    ]);
  });

  it("rejects invalid driver requests", async () => {
    const existing = await seedDriver({ code: "DRV-001" });

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/drivers",
      payload: {
        code: "DRV-001",
        name: "Another driver",
        licenseNo: "DL-2",
        licenseExpiresOn: "2026-12-31",
      },
    });
    expect(duplicate.statusCode).toBe(409);

    const badDate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/drivers",
      payload: {
        code: "DRV-BAD",
        name: "Bad date",
        licenseNo: "DL-3",
        licenseExpiresOn: "2026-13-01",
      },
    });
    expect(badDate.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/drivers/${existing}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/drivers/${randomUUID()}/archive`,
    });
    expect(unknown.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/drivers/not-a-uuid",
      payload: { name: "Nope" },
    });
    expect(badId.statusCode).toBe(400);
  });

  it("creates an item package and records an audit entry", async () => {
    const itemId = await seedItem();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: {
        unit: "BOX",
        factor: 12,
        barcode: "6900000000000",
        isDefault: true,
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      itemId,
      unit: "BOX",
      factor: 12,
      barcode: "6900000000000",
      isDefault: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "item_package.create",
      entity: "item_package",
      entityId: response.json().id,
    });
  });

  it("lists, updates and deletes item packages", async () => {
    const itemId = await seedItem();
    const packageId = await seedItemPackage(itemId, {
      unit: "BOX",
      factor: 12,
      isDefault: true,
    });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${itemId}/packages`,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0]).toMatchObject({ id: packageId, isDefault: true });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}/packages/${packageId}`,
      payload: { factor: 24, barcode: null, isDefault: false },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: packageId,
      factor: 24,
      barcode: null,
      isDefault: false,
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/packages/${packageId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select count(*)::int as total from mdm.item_package where id = $1`,
      [packageId],
    );
    expect(stored.rows[0]["total"]).toBe(0);

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/packages/${packageId}`,
    });
    expect(missing.statusCode).toBe(404);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "item_package.update",
      "item_package.delete",
    ]);
  });

  it("enforces one default package and unique units per item", async () => {
    const itemId = await seedItem();
    const first = await seedItemPackage(itemId, { unit: "BOX", isDefault: true });

    const secondDefault = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: { unit: "CARTON", factor: 24, isDefault: true },
    });
    expect(secondDefault.statusCode).toBe(409);

    const duplicateUnit = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: { unit: "BOX", factor: 6 },
    });
    expect(duplicateUnit.statusCode).toBe(409);

    const unsetDefault = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}/packages/${first}`,
      payload: { isDefault: false },
    });
    expect(unsetDefault.statusCode).toBe(200);

    const newDefault = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: { unit: "CARTON", factor: 24, isDefault: true },
    });
    expect(newDefault.statusCode).toBe(201);
  });

  it("rejects invalid item package requests", async () => {
    const itemId = await seedItem();
    const packageId = await seedItemPackage(itemId);

    const unknownItem = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${randomUUID()}/packages`,
    });
    expect(unknownItem.statusCode).toBe(404);

    const zeroFactor = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/packages`,
      payload: { unit: "CARTON", factor: 0 },
    });
    expect(zeroFactor.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}/packages/${packageId}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownPackage = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}/packages/${randomUUID()}`,
      payload: { factor: 2 },
    });
    expect(unknownPackage.statusCode).toBe(404);

    const badPackageId = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/packages/not-a-uuid`,
    });
    expect(badPackageId.statusCode).toBe(400);
  });

  it("creates a carrier qualification and records an audit entry", async () => {
    const carrierId = await seedCarrier();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId,
        type: "INSURANCE",
        referenceNo: "POL-2026-001",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
        notes: "cargo insurance",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      carrierId,
      carrierName: "Fast",
      type: "INSURANCE",
      referenceNo: "POL-2026-001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      notes: "cargo insurance",
      archivedAt: null,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "carrier_qualification.create",
      entity: "carrier_qualification",
      entityId: response.json().id,
    });
  });

  it("lists carrier qualifications with carrier and active filters", async () => {
    const carrierA = await seedCarrier();
    const carrierB = await seedCarrier();
    const active = await seedCarrierQualification(carrierA, { type: "LICENSE" });
    const archived = await seedCarrierQualification(carrierA, {
      type: "INSURANCE",
      archivedAt: new Date(),
    });
    await seedCarrierQualification(carrierB, { type: "CERTIFICATE" });

    const all = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-qualifications",
    });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(3);

    const byCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carrier-qualifications?carrierId=${carrierA}`,
    });
    expect(byCarrier.statusCode).toBe(200);
    expect(byCarrier.json().items).toHaveLength(2);

    const onlyActive = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-qualifications?active=true",
    });
    expect(onlyActive.json().items.map((item: { id: string }) => item.id)).toContain(active);

    const onlyArchived = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/carrier-qualifications?active=false",
    });
    expect(onlyArchived.json().items).toHaveLength(1);
    expect(onlyArchived.json().items[0]).toMatchObject({ id: archived });
  });

  it("archives a carrier qualification without deleting it", async () => {
    const carrierId = await seedCarrier();
    const qualificationId = await seedCarrierQualification(carrierId);

    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-qualifications/${qualificationId}/archive`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select archived_at from mdm.carrier_qualification where id = $1`,
      [qualificationId],
    );
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0]["archived_at"]).not.toBeNull();
    expect(auditRecords.map((record) => record.action)).toEqual([
      "carrier_qualification.archive",
    ]);
  });

  it("rejects invalid carrier qualification requests", async () => {
    const carrierId = await seedCarrier();
    await seedCarrierQualification(carrierId, {
      type: "LICENSE",
      referenceNo: "REF-DUP",
    });

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId,
        type: "LICENSE",
        referenceNo: "REF-DUP",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(duplicate.statusCode).toBe(409);

    const unknownCarrier = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId: randomUUID(),
        type: "LICENSE",
        referenceNo: "REF-2",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(unknownCarrier.statusCode).toBe(404);

    const invertedValidity = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId,
        type: "LICENSE",
        referenceNo: "REF-3",
        validFrom: "2026-12-31",
        validTo: "2026-01-01",
      },
    });
    expect(invertedValidity.statusCode).toBe(400);

    const unknownArchive = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-qualifications/${randomUUID()}/archive`,
    });
    expect(unknownArchive.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/carrier-qualifications/not-a-uuid/archive",
    });
    expect(badId.statusCode).toBe(400);
  });

  it("creates a customer contact and records an audit entry", async () => {
    const customerId = await seedCustomer();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: {
        name: "Wang Fang",
        email: "wang@example.com",
        phone: "13800000000",
        title: "Buyer",
        isPrimary: true,
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      customerId,
      name: "Wang Fang",
      email: "wang@example.com",
      phone: "13800000000",
      title: "Buyer",
      isPrimary: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "customer_contact.create",
      entity: "customer_contact",
      entityId: response.json().id,
    });
  });

  it("keeps only one primary contact per customer", async () => {
    const customerId = await seedCustomer();
    const first = await seedCustomerContact(customerId, { name: "First", isPrimary: true });
    await seedCustomerContact(customerId, { name: "Second" });

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: { name: "Third", isPrimary: true },
    });
    expect(created.statusCode).toBe(201);
    const third = created.json().id as string;

    const afterCreate = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
    });
    expect(afterCreate.statusCode).toBe(200);
    expect(afterCreate.json().items).toHaveLength(3);
    expect(afterCreate.json().items.filter((item: { isPrimary: boolean }) => item.isPrimary)).toEqual([
      expect.objectContaining({ id: third }),
    ]);

    const promoted = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${first}`,
      payload: { isPrimary: true },
    });
    expect(promoted.statusCode).toBe(200);

    const afterPatch = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
    });
    expect(afterPatch.json().items.filter((item: { isPrimary: boolean }) => item.isPrimary)).toEqual([
      expect.objectContaining({ id: first }),
    ]);
  });

  it("updates and deletes a customer contact", async () => {
    const customerId = await seedCustomer();
    const contactId = await seedCustomerContact(customerId, {
      name: "Old",
      email: null,
      isPrimary: true,
    });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
      payload: { name: "New", email: "new@example.com", phone: null, isPrimary: false },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: contactId,
      name: "New",
      email: "new@example.com",
      phone: null,
      isPrimary: false,
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select count(*)::int as total from mdm.customer_contact where id = $1`,
      [contactId],
    );
    expect(stored.rows[0]["total"]).toBe(0);

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
    });
    expect(missing.statusCode).toBe(404);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "customer_contact.update",
      "customer_contact.delete",
    ]);
  });

  it("rejects invalid customer contact requests", async () => {
    const customerId = await seedCustomer();
    const contactId = await seedCustomerContact(customerId);

    const unknownCustomer = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${randomUUID()}/contacts`,
    });
    expect(unknownCustomer.statusCode).toBe(404);

    const badEmail = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: { name: "Bad", email: "not-an-email" },
    });
    expect(badEmail.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownContact = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${randomUUID()}`,
      payload: { name: "Nope" },
    });
    expect(unknownContact.statusCode).toBe(404);

    const badContactId = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/customers/${customerId}/contacts/not-a-uuid`,
    });
    expect(badContactId.statusCode).toBe(400);
  });

  it("backfills a primary contact from customer fields on read", async () => {
    const customerId = await seedCustomer({
      contactName: "Alice Chen",
      contactPhone: "+86-21-5555-0101",
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(1);
    expect(response.json().items[0]).toMatchObject({
      customerId,
      name: "Alice Chen",
      phone: "+86-21-5555-0101",
      isPrimary: true,
    });

    const stored = await pool.query(
      `select count(*)::int as total from mdm.customer_contact
        where tenant_id = $1 and customer_id = $2 and is_primary`,
      [tenantId, customerId],
    );
    expect(stored.rows[0]["total"]).toBe(1);
  });

  it("backfills legacy customers through the data migration", async () => {
    const customerId = await seedCustomer({
      contactName: "Legacy Contact",
      contactPhone: "+86-21-0000-0000",
    });
    const before = await pool.query(
      `select count(*)::int as total from mdm.customer_contact where customer_id = $1`,
      [customerId],
    );
    expect(before.rows[0]["total"]).toBe(0);

    const sql = readFileSync(join(migrationsDir, "0011_customer_contact_backfill.sql"), "utf8");
    await pool.query(sql);

    const rows = await pool.query(
      `select name, phone, is_primary from mdm.customer_contact where customer_id = $1`,
      [customerId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      name: "Legacy Contact",
      phone: "+86-21-0000-0000",
      is_primary: true,
    });
  });

  it("syncs primary contact changes to customer contact fields", async () => {
    const customerId = await seedCustomer();

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: { name: "Alice", phone: "111", isPrimary: true },
    });
    expect(created.statusCode).toBe(201);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: "Alice",
      contact_phone: "111",
    });

    const contactId = created.json().id as string;
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${contactId}`,
      payload: { phone: "222" },
    });
    expect(updated.statusCode).toBe(200);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: "Alice",
      contact_phone: "222",
    });

    const replacement = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/customers/${customerId}/contacts`,
      payload: { name: "Bob", phone: "333", isPrimary: true },
    });
    expect(replacement.statusCode).toBe(201);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: "Bob",
      contact_phone: "333",
    });

    const replacementId = replacement.json().id as string;
    const unset = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${replacementId}`,
      payload: { isPrimary: false },
    });
    expect(unset.statusCode).toBe(200);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: null,
      contact_phone: null,
    });

    const promoteAgain = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${replacementId}`,
      payload: { isPrimary: true },
    });
    expect(promoteAgain.statusCode).toBe(200);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: "Bob",
      contact_phone: "333",
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/customers/${customerId}/contacts/${replacementId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(await customerContactFields(customerId)).toEqual({
      contact_name: null,
      contact_phone: null,
    });
  });

  it("lets a customer manage only their own addresses", async () => {
    const customerId = await seedCustomer();
    const headers = { "x-test-customer-id": customerId };

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/customer/addresses",
      headers,
      payload: {
        label: "Home",
        line1: "1 Home Road",
        city: "Shanghai",
        country: "CN",
        latitude: 31.2304,
        longitude: 121.4737,
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      ownerType: "customer",
      ownerId: customerId,
      label: "Home",
    });
    const addressId = created.json().id as string;

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/customer/addresses",
      headers,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0]).toMatchObject({ id: addressId, ownerId: customerId });

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/customer/addresses/${addressId}`,
      headers,
      payload: { line2: "Unit 2", city: "Suzhou" },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({ id: addressId, line2: "Unit 2", city: "Suzhou" });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/customer/addresses/${addressId}`,
      headers,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const after = await app.inject({
      method: "GET",
      url: "/api/v1/customer/addresses",
      headers,
    });
    expect(after.json().items).toHaveLength(0);
  });

  it("rejects owner overrides in the customer address API", async () => {
    const customerId = await seedCustomer();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/customer/addresses",
      headers: { "x-test-customer-id": customerId },
      payload: {
        ownerType: "warehouse",
        ownerId: randomUUID(),
        label: "Home",
        line1: "1 Home Road",
        city: "Shanghai",
        country: "CN",
      },
    });
    expect(response.statusCode).toBe(400);
  });

  it("does not expose another customer's addresses", async () => {
    const customerA = await seedCustomer();
    const customerB = await seedCustomer();
    const other = await seedAddress("customer", customerB, { label: "Other" });
    const own = await seedAddress("customer", customerA, { label: "Own" });
    const headers = { "x-test-customer-id": customerA };

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/customer/addresses",
      headers,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((item: { id: string }) => item.id)).toEqual([own]);
    expect(list.json().items.map((item: { id: string }) => item.id)).not.toContain(other);

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/customer/addresses/${other}`,
      headers,
      payload: { city: "Suzhou" },
    });
    expect(patch.statusCode).toBe(404);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/customer/addresses/${other}`,
      headers,
    });
    expect(deleted.statusCode).toBe(404);

    const stored = await pool.query(`select count(*)::int as total from mdm.address where id = $1`, [
      other,
    ]);
    expect(stored.rows[0]["total"]).toBe(1);
  });

  it("rejects unbound customer accounts", async () => {
    const list = await app.inject({
      method: "GET",
      url: "/api/v1/customer/addresses",
    });
    expect(list.statusCode).toBe(403);

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/customer/addresses",
      payload: {
        label: "Home",
        line1: "1 Home Road",
        city: "Shanghai",
        country: "CN",
      },
    });
    expect(create.statusCode).toBe(403);
  });

  it("creates a service area and records an audit entry", async () => {
    const carrierId = await seedCarrier();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas`,
      payload: { city: "Shanghai", region: "Pudong", radiusKm: 15.5 },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      carrierId,
      city: "Shanghai",
      region: "Pudong",
      radiusKm: 15.5,
      active: true,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "service_area.create",
      entity: "service_area",
      entityId: response.json().id,
    });
  });

  it("lists, updates and deletes service areas", async () => {
    const carrierId = await seedCarrier();
    const areaId = await seedServiceArea(carrierId, { city: "Shanghai", region: "Pudong" });
    const archived = await seedServiceArea(carrierId, {
      city: "Suzhou",
      region: "Industrial Park",
      active: false,
    });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas`,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(2);

    const onlyActive = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas?active=true`,
    });
    expect(onlyActive.statusCode).toBe(200);
    expect(onlyActive.json().items.map((item: { id: string }) => item.id)).toEqual([areaId]);
    expect(onlyActive.json().items.map((item: { id: string }) => item.id)).not.toContain(archived);

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/${areaId}`,
      payload: { region: "Hongqiao", radiusKm: 25, active: false },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      id: areaId,
      region: "Hongqiao",
      radiusKm: 25,
      active: false,
    });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/${areaId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(`select count(*)::int as total from mdm.service_area where id = $1`, [
      areaId,
    ]);
    expect(stored.rows[0]["total"]).toBe(0);
    expect(auditRecords.map((record) => record.action)).toEqual([
      "service_area.update",
      "service_area.delete",
    ]);
  });

  it("rejects invalid service area requests", async () => {
    const carrierId = await seedCarrier();
    const areaId = await seedServiceArea(carrierId);

    const duplicate = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas`,
      payload: { city: "Shanghai", region: "Pudong", radiusKm: 10 },
    });
    expect(duplicate.statusCode).toBe(409);

    const zeroRadius = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas`,
      payload: { city: "Beijing", region: "Chaoyang", radiusKm: 0 },
    });
    expect(zeroRadius.statusCode).toBe(400);

    const unknownCarrier = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carriers/${randomUUID()}/service-areas`,
    });
    expect(unknownCarrier.statusCode).toBe(404);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/${areaId}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknownArea = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/${randomUUID()}`,
      payload: { radiusKm: 5 },
    });
    expect(unknownArea.statusCode).toBe(404);

    const badAreaId = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/carriers/${carrierId}/service-areas/not-a-uuid`,
    });
    expect(badAreaId.statusCode).toBe(400);
  });

  it("creates a holiday and records an audit entry", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/holidays",
      payload: { region: "CN", date: "2026-10-01", name: "National Day" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      region: "CN",
      date: "2026-10-01",
      name: "National Day",
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "holiday.create",
      entity: "holiday",
      entityId: response.json().id,
    });
  });

  it("lists holidays by region and date range", async () => {
    const first = await seedHoliday({ region: "CN", date: "2026-01-01", name: "New Year" });
    const second = await seedHoliday({ region: "CN", date: "2026-10-01" });
    await seedHoliday({ region: "JP", date: "2026-01-01", name: "New Year JP" });
    await seedHoliday({ region: "CN", date: "2025-10-01", name: "Old" });

    const inRange = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/holidays?region=CN&from=2026-01-01&to=2026-12-31",
    });
    expect(inRange.statusCode).toBe(200);
    expect(inRange.json().items.map((item: { id: string }) => item.id)).toEqual([first, second]);

    const jp = await app.inject({ method: "GET", url: "/api/v1/mdm/holidays?region=JP" });
    expect(jp.statusCode).toBe(200);
    expect(jp.json().items).toHaveLength(1);

    const inverted = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/holidays?from=2026-12-31&to=2026-01-01",
    });
    expect(inverted.statusCode).toBe(400);
  });

  it("updates and deletes a holiday", async () => {
    const holidayId = await seedHoliday();

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/holidays/${holidayId}`,
      payload: { name: "National Day Holiday", date: "2026-10-02" },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({ id: holidayId, name: "National Day Holiday", date: "2026-10-02" });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/holidays/${holidayId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(`select count(*)::int as total from mdm.holiday where id = $1`, [
      holidayId,
    ]);
    expect(stored.rows[0]["total"]).toBe(0);
    expect(auditRecords.map((record) => record.action)).toEqual(["holiday.update", "holiday.delete"]);
  });

  it("rejects invalid holiday requests", async () => {
    const existing = await seedHoliday();

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/holidays",
      payload: { region: "CN", date: "2026-10-01", name: "Duplicate" },
    });
    expect(duplicate.statusCode).toBe(409);

    const badDate = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/holidays",
      payload: { region: "CN", date: "2026-13-01", name: "Bad" },
    });
    expect(badDate.statusCode).toBe(400);

    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/holidays/${existing}`,
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const unknown = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/holidays/${randomUUID()}`,
    });
    expect(unknown.statusCode).toBe(404);

    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/holidays/not-a-uuid",
      payload: { name: "Nope" },
    });
    expect(badId.statusCode).toBe(400);
  });

  it("isolates holidays by tenant", async () => {
    const other = await seedHoliday({
      tenant: otherTenantId,
      region: "CN",
      date: "2026-10-01",
      name: "Other tenant",
    });

    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/holidays" });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((item: { id: string }) => item.id)).not.toContain(other);

    const createSame = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/holidays",
      payload: { region: "CN", date: "2026-10-01", name: "Our tenant" },
    });
    expect(createSame.statusCode).toBe(201);

    const patchOther = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/holidays/${other}`,
      payload: { name: "Nope" },
    });
    expect(patchOther.statusCode).toBe(404);

    const deleteOther = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/holidays/${other}`,
    });
    expect(deleteOther.statusCode).toBe(404);
  });

  it("creates an item attachment and records an audit entry", async () => {
    const itemId = await seedItem();
    const fileId = seedFile();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId, kind: "IMAGE" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ itemId, fileId, kind: "IMAGE" });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "item_attachment.create",
      entity: "item_attachment",
      entityId: response.json().id,
    });
  });

  it("lists and deletes item attachments", async () => {
    const itemId = await seedItem();
    const imageFile = seedFile();
    const specFile = seedFile();
    const attachmentId = await seedItemAttachment(itemId, imageFile, { kind: "IMAGE" });
    await seedItemAttachment(itemId, specFile, { kind: "SPEC" });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(2);
    expect(list.json().items[0]).toMatchObject({ id: attachmentId, fileId: imageFile, kind: "IMAGE" });

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/attachments/${attachmentId}`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const stored = await pool.query(
      `select count(*)::int as total from mdm.item_attachment where id = $1`,
      [attachmentId],
    );
    expect(stored.rows[0]["total"]).toBe(0);
    expect(auditRecords.map((record) => record.action)).toEqual(["item_attachment.delete"]);
  });

  it("rejects invalid item attachment requests", async () => {
    const itemId = await seedItem();
    const fileId = seedFile();
    await seedItemAttachment(itemId, fileId);

    const duplicate = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId, kind: "OTHER" },
    });
    expect(duplicate.statusCode).toBe(409);

    const unknownItem = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${randomUUID()}/attachments`,
    });
    expect(unknownItem.statusCode).toBe(404);

    const unknownFile = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId: randomUUID() },
    });
    expect(unknownFile.statusCode).toBe(404);

    const otherTenantFile = seedFile(otherTenantId);
    const foreignFile = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId: otherTenantFile },
    });
    expect(foreignFile.statusCode).toBe(404);

    const badFileId = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId: "not-a-uuid" },
    });
    expect(badFileId.statusCode).toBe(400);

    const badAttachmentId = await app.inject({
      method: "DELETE",
      url: `/api/v1/mdm/items/${itemId}/attachments/not-a-uuid`,
    });
    expect(badAttachmentId.statusCode).toBe(400);
  });

  it("uses OTHER as the default attachment kind", async () => {
    const itemId = await seedItem();
    const fileId = seedFile();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/items/${itemId}/attachments`,
      payload: { fileId },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ kind: "OTHER" });
  });

  it("reads, sets and clears a customer credit limit", async () => {
    const customerId = await seedCustomer();

    const initial = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({ creditLimit: null, currency: "CNY" });

    const set = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: 500000, currency: "USD" },
    });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toEqual({ creditLimit: 500000, currency: "USD" });
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "customer.credit_limit.update",
      entity: "customer",
      entityId: customerId,
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
    });
    expect(fetched.json()).toEqual({ creditLimit: 500000, currency: "USD" });

    const cleared = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual({ creditLimit: null, currency: "USD" });
  });

  it("rejects invalid credit limit requests", async () => {
    const customerId = await seedCustomer();

    const negative = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: -1 },
    });
    expect(negative.statusCode).toBe(400);

    const fractional = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: 1.5 },
    });
    expect(fractional.statusCode).toBe(400);

    const badCurrency = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: { creditLimit: 100, currency: "usd" },
    });
    expect(badCurrency.statusCode).toBe(400);

    const missingLimit = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${customerId}/credit-limit`,
      payload: {},
    });
    expect(missingLimit.statusCode).toBe(400);

    const unknown = randomUUID();
    const unknownGet = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${unknown}/credit-limit`,
    });
    expect(unknownGet.statusCode).toBe(404);

    const unknownPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${unknown}/credit-limit`,
      payload: { creditLimit: 100 },
    });
    expect(unknownPatch.statusCode).toBe(404);
  });

  it("isolates customer credit limits by tenant", async () => {
    const otherCustomer = await seedCustomer({ tenant: otherTenantId });

    const get = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/customers/${otherCustomer}/credit-limit`,
    });
    expect(get.statusCode).toBe(404);

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/customers/${otherCustomer}/credit-limit`,
      payload: { creditLimit: 123 },
    });
    expect(patch.statusCode).toBe(404);
  });

  it("detects duplicate customers by normalized name, email and phone", async () => {
    const first = await seedCustomer({
      name: "Acme Ltd",
      email: "sales@acme.com",
      contactPhone: "+86-21-5555-0101",
    });
    const second = await seedCustomer({
      name: " acme ltd ",
      email: "SALES@ACME.COM",
      contactPhone: "862155550101",
    });
    await seedCustomer({ name: "Beta", email: null, contactPhone: null });
    const fourth = await seedCustomer({ name: "Acme Ltd", email: "other@acme.com" });
    const otherTenant = await seedCustomer({
      tenant: otherTenantId,
      name: "Acme Ltd",
      email: "sales@acme.com",
      contactPhone: "+86-21-5555-0101",
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/customers/duplicates",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(3);

    const nameGroup = response.json().items.find(
      (group: { matchType: string }) => group.matchType === "name",
    );
    const emailGroup = response.json().items.find(
      (group: { matchType: string }) => group.matchType === "email",
    );
    const phoneGroup = response.json().items.find(
      (group: { matchType: string }) => group.matchType === "phone",
    );
    expect(nameGroup).toMatchObject({ key: "acme ltd" });
    expect(nameGroup.customers.map((customer: { id: string }) => customer.id)).toEqual([
      first,
      second,
      fourth,
    ]);
    expect(emailGroup).toMatchObject({ key: "sales@acme.com" });
    expect(emailGroup.customers.map((customer: { id: string }) => customer.id)).toEqual([
      first,
      second,
    ]);
    expect(phoneGroup).toMatchObject({ key: "862155550101" });
    expect(phoneGroup.customers.map((customer: { id: string }) => customer.id)).toEqual([
      first,
      second,
    ]);

    const allIds = response
      .json()
      .items.flatMap((group: { customers: Array<{ id: string }> }) =>
        group.customers.map((customer) => customer.id),
      );
    expect(allIds).not.toContain(otherTenant);
  });

  it("ignores empty values when detecting duplicate customers", async () => {
    await seedCustomer({ name: "Alpha", email: "", contactPhone: "" });
    await seedCustomer({ name: "Beta", email: null, contactPhone: null });
    await seedCustomer({ name: "Gamma" });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/customers/duplicates",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([]);
  });

  it("exposes an active customer catalog within the tenant", async () => {
    const customerId = await seedCustomer();
    const activeWarehouse = await seedWarehouse();
    const inactiveWarehouse = await seedWarehouse();
    const activeItem = await seedItem();
    const inactiveItem = await seedItem();
    await seedWarehouse(otherTenantId);
    await seedItem(otherTenantId);
    await pool.query(`update mdm.warehouse set active = false where id = $1`, [inactiveWarehouse]);
    await pool.query(`update mdm.item set active = false where id = $1`, [inactiveItem]);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/customer/catalog",
      headers: {
        "x-test-roles": "customer",
        "x-test-customer-id": customerId,
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().warehouses).toHaveLength(1);
    expect(response.json().warehouses[0]).toMatchObject({
      id: activeWarehouse,
      name: "Main",
      city: "Shanghai",
    });
    expect(Object.keys(response.json().warehouses[0]).sort()).toEqual([
      "city",
      "code",
      "id",
      "name",
    ]);
    expect(response.json().items).toHaveLength(1);
    expect(response.json().items[0]).toMatchObject({ id: activeItem, name: "Box", unit: "PCS" });
    expect(Object.keys(response.json().items[0]).sort()).toEqual(["id", "name", "sku", "unit"]);
  });

  it("rejects non-customer roles and unbound customers from the catalog", async () => {
    const customerId = await seedCustomer();

    const admin = await app.inject({
      method: "GET",
      url: "/api/v1/customer/catalog",
      headers: { "x-test-customer-id": customerId },
    });
    expect(admin.statusCode).toBe(403);

    const staff = await app.inject({
      method: "GET",
      url: "/api/v1/customer/catalog",
      headers: { "x-test-roles": "staff", "x-test-customer-id": customerId },
    });
    expect(staff.statusCode).toBe(403);

    const unbound = await app.inject({
      method: "GET",
      url: "/api/v1/customer/catalog",
      headers: { "x-test-roles": "customer" },
    });
    expect(unbound.statusCode).toBe(403);
  });

  it("exposes customer credit through the module port", async () => {
    const base = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: false,
      },
    };
    const port = mdmModule.createPorts?.(base, {})?.mdm as MdmPort | undefined;
    expect(port?.getCustomerCredit).toBeTypeOf("function");

    const customerId = await seedCustomer();
    expect(await port!.getCustomerCredit!(tenantId, customerId)).toBeNull();

    await pool.query(
      `update mdm.customer set credit_limit = 500000, credit_currency = 'USD' where id = $1`,
      [customerId],
    );
    expect(await port!.getCustomerCredit!(tenantId, customerId)).toEqual({
      limit: 500000,
      currency: "USD",
    });

    const otherCustomer = await seedCustomer({ tenant: otherTenantId });
    await pool.query(
      `update mdm.customer set credit_limit = 999, credit_currency = 'CNY' where id = $1`,
      [otherCustomer],
    );
    expect(await port!.getCustomerCredit!(tenantId, otherCustomer)).toBeNull();
  });
});
