import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, actorId, seedCustomer, seedWarehouse, seedCarrier, seedItem } = env;

describe.skipIf(!env.databaseReady)("mdm master data routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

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
});
