import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, otherTenantId, seedCarrier, seedItem } = env;

describe.skipIf(!env.databaseReady)("mdm dangerous goods routes", () => {
  let app: FastifyInstance;
  beforeEach(async () => { ({ app } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  it("defaults existing and newly created items to non-dangerous", async () => {
    const itemId = await seedItem();
    const stored = await pool.query(
      `select dangerous_goods, hazard_class, un_number from mdm.item where id = $1`,
      [itemId],
    );
    expect(stored.rows[0]).toEqual({
      dangerous_goods: false,
      hazard_class: null,
      un_number: null,
    });
    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/items?q=Box" });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0]).toMatchObject({
      id: itemId,
      dangerousGoods: false,
      hazardClass: null,
      unNumber: null,
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: { sku: "SKU-PLAIN", name: "Plain Item" },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      dangerousGoods: false,
      hazardClass: null,
      unNumber: null,
    });
  });

  it("creates a dangerous goods item and validates the payload", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: {
        sku: "SKU-DG1",
        name: "Chemical",
        dangerousGoods: true,
        hazardClass: "3",
        unNumber: "UN1234",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      sku: "SKU-DG1",
      dangerousGoods: true,
      hazardClass: "3",
      unNumber: "UN1234",
    });
    const stored = await pool.query(
      `select dangerous_goods, hazard_class, un_number from mdm.item where id = $1`,
      [created.json().id],
    );
    expect(stored.rows[0]).toEqual({
      dangerous_goods: true,
      hazard_class: "3",
      un_number: "UN1234",
    });

    const missingHazard = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: { sku: "SKU-DG2", name: "Chemical", dangerousGoods: true, unNumber: "UN1234" },
    });
    expect(missingHazard.statusCode).toBe(400);
    const missingUn = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: { sku: "SKU-DG3", name: "Chemical", dangerousGoods: true, hazardClass: "3" },
    });
    expect(missingUn.statusCode).toBe(400);
    const badUn = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: {
        sku: "SKU-DG4",
        name: "Chemical",
        dangerousGoods: true,
        hazardClass: "3",
        unNumber: "1234",
      },
    });
    expect(badUn.statusCode).toBe(400);
    const badHazard = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: {
        sku: "SKU-DG5",
        name: "Chemical",
        dangerousGoods: true,
        hazardClass: "x".repeat(21),
        unNumber: "UN1234",
      },
    });
    expect(badHazard.statusCode).toBe(400);
  });

  it("switches dangerous goods flags and clears classification fields", async () => {
    const itemId = await seedItem();
    const missingFields = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { dangerousGoods: true },
    });
    expect(missingFields.statusCode).toBe(400);

    const enabled = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { dangerousGoods: true, hazardClass: "3", unNumber: "UN1234" },
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json()).toMatchObject({
      dangerousGoods: true,
      hazardClass: "3",
      unNumber: "UN1234",
    });

    const clearHazard = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { hazardClass: null },
    });
    expect(clearHazard.statusCode).toBe(400);
    const clearUn = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { unNumber: null },
    });
    expect(clearUn.statusCode).toBe(400);

    const disabled = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { dangerousGoods: false, hazardClass: null, unNumber: null },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toMatchObject({
      dangerousGoods: false,
      hazardClass: null,
      unNumber: null,
    });

    const staged = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { hazardClass: "8", unNumber: "UN5678" },
    });
    expect(staged.statusCode).toBe(200);
    const reenabled = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { dangerousGoods: true },
    });
    expect(reenabled.statusCode).toBe(200);
    expect(reenabled.json()).toMatchObject({
      dangerousGoods: true,
      hazardClass: "8",
      unNumber: "UN5678",
    });

    const badUn = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${itemId}`,
      payload: { unNumber: "UN12" },
    });
    expect(badUn.statusCode).toBe(400);
  });

  it("handles missing and cross-tenant items", async () => {
    const ownItem = await seedItem();
    const otherItem = await seedItem(otherTenantId);
    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/items?q=Box" });
    expect(list.json().items.map((item: { id: string }) => item.id)).toEqual([ownItem]);

    const unknown = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${randomUUID()}`,
      payload: { name: "Nope" },
    });
    expect(unknown.statusCode).toBe(404);
    const badId = await app.inject({
      method: "PATCH",
      url: "/api/v1/mdm/items/not-a-uuid",
      payload: { name: "Nope" },
    });
    expect(badId.statusCode).toBe(400);
    const crossTenant = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/items/${otherItem}`,
      payload: { dangerousGoods: true, hazardClass: "3", unNumber: "UN1234" },
    });
    expect(crossTenant.statusCode).toBe(404);
    const otherStored = await pool.query(
      `select dangerous_goods from mdm.item where id = $1`,
      [otherItem],
    );
    expect(otherStored.rows[0]["dangerous_goods"]).toBe(false);
  });

  it("supports HAZMAT carrier qualifications", async () => {
    const carrierId = await seedCarrier();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId,
        type: "HAZMAT",
        referenceNo: "HAZ-2026-001",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ carrierId, type: "HAZMAT" });
    const list = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carrier-qualifications?carrierId=${carrierId}`,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((item: { type: string }) => item.type)).toContain("HAZMAT");
    const archived = await app.inject({
      method: "PATCH",
      url: `/api/v1/mdm/carrier-qualifications/${created.json().id}/archive`,
    });
    expect(archived.statusCode).toBe(200);
    const archivedList = await app.inject({
      method: "GET",
      url: `/api/v1/mdm/carrier-qualifications?carrierId=${carrierId}&active=false`,
    });
    expect(archivedList.json().items[0]).toMatchObject({ id: created.json().id, type: "HAZMAT" });
    const invalidType = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/carrier-qualifications",
      payload: {
        carrierId,
        type: "PERMIT",
        referenceNo: "X-1",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      },
    });
    expect(invalidType.statusCode).toBe(400);
  });

  it("applies dangerous goods fields through change request approval", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/items",
      payload: { sku: "SKU-CR-DG", name: "CR Item" },
    });
    const itemId = created.json().id as string;
    const proposed = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: {
        entityType: "item",
        entityId: itemId,
        changes: { dangerousGoods: true, hazardClass: "8", unNumber: "UN2468" },
      },
    });
    expect(proposed.statusCode).toBe(201);
    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${proposed.json().id}/approve`,
      headers: { "x-test-permissions": "platform:admin", "x-test-user-id": randomUUID() },
    });
    expect(approved.statusCode).toBe(200);
    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/items?q=SKU-CR-DG" });
    expect(list.json().items[0]).toMatchObject({
      id: itemId,
      dangerousGoods: true,
      hazardClass: "8",
      unNumber: "UN2468",
    });
  });
});
