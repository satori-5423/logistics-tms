import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, actorId, seedCustomer, seedWarehouse, seedAddress } = env;

describe.skipIf(!env.databaseReady)("mdm address routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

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
});
