import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, mdmMigrationsDir } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId, seedItem, seedWarehouse } = env;

describe.skipIf(!env.databaseReady)("mdm item and warehouse version routes", () => {
  let app: FastifyInstance;
  beforeEach(async () => { ({ app } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  it("backfills version 1 for existing items and warehouses", async () => {
    const itemId = await seedItem();
    await pool.query(
      `update mdm.item
          set name = 'Legacy Chemical', unit = 'BOX', weight_kg = 12.5, volume_m3 = 0.25,
              batch_tracked = true, expiry_tracked = true, dangerous_goods = true,
              hazard_class = '3', un_number = 'UN1234'
        where id = $1`,
      [itemId],
    );
    const warehouseId = await seedWarehouse();
    await pool.query(
      `update mdm.warehouse set name = 'Legacy WH', active = false where id = $1`,
      [warehouseId],
    );
    const sql = readFileSync(
      join(mdmMigrationsDir, "0020_item_warehouse_version.sql"),
      "utf8",
    );
    await pool.query(sql);

    const itemVersions = await pool.query(
      `select version, sku, name, unit, weight_kg::float8 as weight_kg,
              volume_m3::float8 as volume_m3, batch_tracked, expiry_tracked,
              dangerous_goods, hazard_class, un_number,
              effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.item_version
        where tenant_id = $1 and item_id = $2`,
      [tenantId, itemId],
    );
    expect(itemVersions.rows).toEqual([
      {
        version: 1,
        sku: expect.stringMatching(/^SKU-/),
        name: "Legacy Chemical",
        unit: "BOX",
        weight_kg: 12.5,
        volume_m3: 0.25,
        batch_tracked: true,
        expiry_tracked: true,
        dangerous_goods: true,
        hazard_class: "3",
        un_number: "UN1234",
        effective_from: "1970-01-01",
        effective_to: null,
      },
    ]);

    const warehouseVersions = await pool.query(
      `select version, code, name, city, address, active,
              effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.warehouse_version
        where tenant_id = $1 and warehouse_id = $2`,
      [tenantId, warehouseId],
    );
    expect(warehouseVersions.rows).toEqual([
      {
        version: 1,
        code: expect.stringMatching(/^WH-/),
        name: "Legacy WH",
        city: "Shanghai",
        address: "1 Road",
        active: false,
        effective_from: "1970-01-01",
        effective_to: null,
      },
    ]);

    const itemAsOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${itemId}?asOf=1970-01-01`,
    });
    expect(itemAsOf.statusCode).toBe(200);
    expect(itemAsOf.json()).toMatchObject({
      id: itemId,
      name: "Legacy Chemical",
      dangerousGoods: true,
      hazardClass: "3",
      unNumber: "UN1234",
    });
    const warehouseAsOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${warehouseId}?asOf=1970-01-01`,
    });
    expect(warehouseAsOf.statusCode).toBe(200);
    expect(warehouseAsOf.json()).toMatchObject({
      id: warehouseId,
      name: "Legacy WH",
      active: false,
    });
  });

  it("creates item versions with dangerous goods snapshots and queries asOf", async () => {
    env.setNow("2026-06-01T10:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: {
        sku: "SKU-DG-V1",
        name: "Chemical v1",
        unit: "BOX",
        weightKg: 12.5,
        volumeM3: 0.25,
        batchTracked: true,
        expiryTracked: true,
        dangerousGoods: true,
        hazardClass: "3",
        unNumber: "UN1234",
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    expect(created.json()).toMatchObject({
      id,
      sku: "SKU-DG-V1",
      dangerousGoods: true,
      hazardClass: "3",
      unNumber: "UN1234",
    });

    const asOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${id}?asOf=2026-06-01`,
    });
    expect(asOf.statusCode).toBe(200);
    expect(asOf.json()).toEqual({
      id,
      sku: "SKU-DG-V1",
      name: "Chemical v1",
      unit: "BOX",
      weightKg: 12.5,
      volumeM3: 0.25,
      batchTracked: true,
      expiryTracked: true,
      dangerousGoods: true,
      hazardClass: "3",
      unNumber: "UN1234",
    });
    const before = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${id}?asOf=2026-05-31`,
    });
    expect(before.statusCode).toBe(404);
    const current = await app.inject({ method: "GET", url: `/api/v1/mdm/items/${id}` });
    expect(current.statusCode).toBe(200);
    expect(current.json()).toMatchObject({ id, sku: "SKU-DG-V1", dangerousGoods: true });

    const versions = await pool.query(
      `select version, dangerous_goods, hazard_class, un_number,
              effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.item_version where item_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      {
        version: 1,
        dangerous_goods: true,
        hazard_class: "3",
        un_number: "UN1234",
        effective_from: "2026-06-01",
        effective_to: null,
      },
    ]);
  });

  it("maintains item history across same-day updates, new dates and boundaries", async () => {
    env.setNow("2026-06-01T09:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: { sku: "SKU-H", name: "Day 1", unit: "PCS" },
    });
    const id = created.json().id as string;

    env.setNow("2026-06-01T15:00:00Z");
    const sameDay = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${id}`,
      payload: { name: "Day 1 PM" },
    });
    expect(sameDay.statusCode).toBe(200);
    let versions = await pool.query(
      `select version, name, dangerous_goods, hazard_class, un_number,
              effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.item_version where item_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      {
        version: 1,
        name: "Day 1 PM",
        dangerous_goods: false,
        hazard_class: null,
        un_number: null,
        effective_from: "2026-06-01",
        effective_to: null,
      },
    ]);

    env.setNow("2026-06-10T09:00:00Z");
    const later = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${id}`,
      payload: {
        name: "Day 10",
        dangerousGoods: true,
        hazardClass: "8",
        unNumber: "UN5678",
      },
    });
    expect(later.statusCode).toBe(200);
    versions = await pool.query(
      `select version, name, dangerous_goods, hazard_class, un_number,
              effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.item_version where item_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      {
        version: 1,
        name: "Day 1 PM",
        dangerous_goods: false,
        hazard_class: null,
        un_number: null,
        effective_from: "2026-06-01",
        effective_to: "2026-06-10",
      },
      {
        version: 2,
        name: "Day 10",
        dangerous_goods: true,
        hazard_class: "8",
        un_number: "UN5678",
        effective_from: "2026-06-10",
        effective_to: null,
      },
    ]);

    const dayBefore = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${id}?asOf=2026-06-09`,
    });
    expect(dayBefore.json()).toMatchObject({
      name: "Day 1 PM",
      dangerousGoods: false,
      hazardClass: null,
      unNumber: null,
    });
    const boundary = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${id}?asOf=2026-06-10`,
    });
    expect(boundary.json()).toMatchObject({
      name: "Day 10",
      dangerousGoods: true,
      hazardClass: "8",
      unNumber: "UN5678",
    });

    env.setNow("2026-06-10T12:00:00Z");
    await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${id}`,
      payload: { name: "Day 10 PM" },
    });
    versions = await pool.query(
      `select version, name, effective_from::text as effective_from,
              effective_to::text as effective_to
         from mdm.item_version where item_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      { version: 1, name: "Day 1 PM", effective_from: "2026-06-01", effective_to: "2026-06-10" },
      { version: 2, name: "Day 10 PM", effective_from: "2026-06-10", effective_to: null },
    ]);

    env.setNow("2026-06-11T09:00:00Z");
    const noop = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${id}`,
      payload: { name: "Day 10 PM" },
    });
    expect(noop.statusCode).toBe(200);
    versions = await pool.query(
      `select count(*)::int as total from mdm.item_version where item_id = $1`,
      [id],
    );
    expect(versions.rows[0]["total"]).toBe(2);

    const current = await app.inject({ method: "GET", url: `/api/v1/mdm/items/${id}` });
    expect(current.json()).toMatchObject({ name: "Day 10 PM", dangerousGoods: true });
  });

  it("maintains warehouse history, archive state and boundaries", async () => {
    env.setNow("2026-06-01T09:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/warehouses",
      payload: { code: "WH-V1", name: "WH 1", city: "Shanghai", address: "1 Road" },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;

    const asOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${id}?asOf=2026-06-01`,
    });
    expect(asOf.statusCode).toBe(200);
    expect(asOf.json()).toMatchObject({
      id,
      code: "WH-V1",
      name: "WH 1",
      city: "Shanghai",
      address: "1 Road",
      active: true,
    });
    const before = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${id}?asOf=2026-05-31`,
    });
    expect(before.statusCode).toBe(404);
    const current = await app.inject({ method: "GET", url: `/api/v1/mdm/warehouses/${id}` });
    expect(current.statusCode).toBe(200);
    expect(current.json()).toMatchObject({ id, name: "WH 1", active: true });

    env.setNow("2026-06-05T09:00:00Z");
    await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/warehouses/${id}`,
      payload: { name: "WH 5", address: null },
    });
    let versions = await pool.query(
      `select version, name, city, address, active,
              effective_from::text as effective_from, effective_to::text as effective_to
         from mdm.warehouse_version where warehouse_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      {
        version: 1,
        name: "WH 1",
        city: "Shanghai",
        address: "1 Road",
        active: true,
        effective_from: "2026-06-01",
        effective_to: "2026-06-05",
      },
      {
        version: 2,
        name: "WH 5",
        city: "Shanghai",
        address: null,
        active: true,
        effective_from: "2026-06-05",
        effective_to: null,
      },
    ]);
    const dayBefore = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${id}?asOf=2026-06-04`,
    });
    expect(dayBefore.json()).toMatchObject({ name: "WH 1", address: "1 Road", active: true });
    const boundary = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${id}?asOf=2026-06-05`,
    });
    expect(boundary.json()).toMatchObject({ name: "WH 5", address: null, active: true });

    env.setNow("2026-06-05T12:00:00Z");
    await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/warehouses/${id}`,
      payload: { city: "Beijing" },
    });
    versions = await pool.query(
      `select version, city, effective_from::text as effective_from,
              effective_to::text as effective_to
         from mdm.warehouse_version where warehouse_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      { version: 1, city: "Shanghai", effective_from: "2026-06-01", effective_to: "2026-06-05" },
      { version: 2, city: "Beijing", effective_from: "2026-06-05", effective_to: null },
    ]);

    env.setNow("2026-06-10T09:00:00Z");
    const archived = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/warehouses/${id}/archive`,
    });
    expect(archived.statusCode).toBe(200);
    versions = await pool.query(
      `select version, city, active, effective_from::text as effective_from,
              effective_to::text as effective_to
         from mdm.warehouse_version where warehouse_id = $1 order by version`,
      [id],
    );
    expect(versions.rows).toEqual([
      { version: 1, city: "Shanghai", active: true, effective_from: "2026-06-01", effective_to: "2026-06-05" },
      { version: 2, city: "Beijing", active: true, effective_from: "2026-06-05", effective_to: "2026-06-10" },
      { version: 3, city: "Beijing", active: false, effective_from: "2026-06-10", effective_to: null },
    ]);
    const activeBefore = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${id}?asOf=2026-06-09`,
    });
    expect(activeBefore.json()).toMatchObject({ active: true });
    const archivedAsOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${id}?asOf=2026-06-10`,
    });
    expect(archivedAsOf.json()).toMatchObject({ active: false });

    const archivedAgain = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/warehouses/${id}/archive`,
    });
    expect(archivedAgain.statusCode).toBe(200);
    versions = await pool.query(
      `select count(*)::int as total from mdm.warehouse_version where warehouse_id = $1`,
      [id],
    );
    expect(versions.rows[0]["total"]).toBe(3);
  });

  it("applies item change requests through versioning", async () => {
    env.setNow("2026-06-01T09:00:00Z");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: { sku: "SKU-CR-V", name: "Original" },
    });
    const id = created.json().id as string;
    env.setNow("2026-06-05T09:00:00Z");
    const proposed = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: {
        entityType: "item",
        entityId: id,
        changes: { name: "Approved", dangerousGoods: true, hazardClass: "3", unNumber: "UN2468" },
      },
    });
    expect(proposed.statusCode).toBe(201);
    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${proposed.json().id}/approve`,
      headers: { "x-test-permissions": "platform:admin", "x-test-user-id": randomUUID() },
    });
    expect(approved.statusCode).toBe(200);
    const old = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${id}?asOf=2026-06-04`,
    });
    expect(old.json()).toMatchObject({
      name: "Original",
      dangerousGoods: false,
      hazardClass: null,
      unNumber: null,
    });
    const next = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${id}?asOf=2026-06-05`,
    });
    expect(next.json()).toMatchObject({
      name: "Approved",
      dangerousGoods: true,
      hazardClass: "3",
      unNumber: "UN2468",
    });
  });

  it("validates asOf and isolates tenants for items and warehouses", async () => {
    env.setNow("2026-06-01T09:00:00Z");
    const item = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: { sku: "SKU-VAL", name: "Valid Item" },
    });
    const itemId = item.json().id as string;
    const warehouse = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/warehouses",
      payload: { code: "WH-VAL", name: "Valid WH", city: "Shanghai" },
    });
    const warehouseId = warehouse.json().id as string;

    for (const path of [`/api/v1/mdm/items/${itemId}`, `/api/v1/mdm/warehouses/${warehouseId}`]) {
      for (const bad of ["2026-13-01", "2026-02-30", "2026-6-1"]) {
        const response = await app.inject({ method: "GET", url: `${path}?asOf=${bad}` });
        expect(response.statusCode).toBe(400);
      }
      const unknown = await app.inject({
        method: "GET",
        url: `${path.replace(/[^/]+$/, randomUUID())}?asOf=2026-06-01`,
      });
      expect(unknown.statusCode).toBe(404);
      const badId = await app.inject({
        method: "GET",
        url: `${path.replace(/[^/]+$/, "not-a-uuid")}?asOf=2026-06-01`,
      });
      expect(badId.statusCode).toBe(404);
    }

    const otherItem = await seedItem(otherTenantId);
    await pool.query(
      `insert into mdm.item_version
         (id, tenant_id, item_id, version, sku, name, unit, effective_from)
       values ($1, $2, $3, 1, 'SKU-OTHER', 'Other Item', 'PCS', '2026-06-01')`,
      [randomUUID(), otherTenantId, otherItem],
    );
    const otherWarehouse = await seedWarehouse(otherTenantId);
    await pool.query(
      `insert into mdm.warehouse_version
         (id, tenant_id, warehouse_id, version, code, name, city, effective_from)
       values ($1, $2, $3, 1, 'WH-OTHER', 'Other WH', 'Shanghai', '2026-06-01')`,
      [randomUUID(), otherTenantId, otherWarehouse],
    );
    const crossItemAsOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/items/${otherItem}?asOf=2026-06-01`,
    });
    expect(crossItemAsOf.statusCode).toBe(404);
    const crossItem = await app.inject({ method: "GET", url: `/api/v1/mdm/items/${otherItem}` });
    expect(crossItem.statusCode).toBe(404);
    const crossWarehouseAsOf = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${otherWarehouse}?asOf=2026-06-01`,
    });
    expect(crossWarehouseAsOf.statusCode).toBe(404);
    const crossWarehouse = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/warehouses/${otherWarehouse}`,
    });
    expect(crossWarehouse.statusCode).toBe(404);
  });
});
