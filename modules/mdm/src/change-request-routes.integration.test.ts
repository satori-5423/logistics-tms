import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMdmTestEnv, type AuditRecord } from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, otherTenantId, actorId, seedCustomer, seedItem, seedCarrier } = env;

describe.skipIf(!env.databaseReady)("mdm change request routes", () => {
  let app: FastifyInstance, auditRecords: AuditRecord[];
  beforeEach(async () => { ({ app, auditRecords } = await env.start()); });
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  const reviewerId = randomUUID();
  const adminHeaders = {
    "x-test-permissions": "platform:admin",
    "x-test-user-id": reviewerId,
  };

  it("proposes, lists and approves a customer change", async () => {
    const customerId = await seedCustomer({ name: "Old name", email: "old@example.com" });
    const proposed = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: {
        entityType: "customer",
        entityId: customerId,
        changes: { name: "New name", city: "Suzhou", email: "new@example.com" },
      },
    });
    expect(proposed.statusCode).toBe(201);
    const created = proposed.json();
    expect(created).toMatchObject({
      entityType: "customer",
      entityId: customerId,
      changes: { name: "New name", city: "Suzhou", email: "new@example.com" },
      status: "PENDING",
      proposedBy: actorId,
      reviewedBy: null,
      reviewNote: null,
      reviewedAt: null,
    });
    expect(auditRecords[0]).toMatchObject({
      tenantId: env.tenantId,
      actorUserId: actorId,
      action: "change_request.create",
      entity: "change_request",
      entityId: created.id,
    });
    expect(JSON.stringify(auditRecords[0]?.data)).not.toContain("New name");

    const pending = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/change-requests?status=PENDING",
    });
    expect(pending.statusCode).toBe(200);
    expect(pending.json().items.map((item: { id: string }) => item.id)).toContain(created.id);

    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${created.id}/approve`,
      headers: adminHeaders,
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({
      id: created.id,
      status: "APPROVED",
      reviewedBy: reviewerId,
      reviewNote: null,
    });
    expect(approved.json().reviewedAt).toBeTruthy();

    const stored = await pool.query(
      `select name, city, email from mdm.customer where id = $1`,
      [customerId],
    );
    expect(stored.rows[0]).toEqual({
      name: "New name",
      city: "Suzhou",
      email: "new@example.com",
    });
    const actions = auditRecords.map((record) => record.action);
    expect(actions).toEqual(expect.arrayContaining(["customer.update", "change_request.approve"]));

    const again = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${created.id}/approve`,
      headers: adminHeaders,
    });
    expect(again.statusCode).toBe(409);

    const approvedList = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/change-requests?status=APPROVED",
    });
    expect(approvedList.json().items.map((item: { id: string }) => item.id)).toContain(created.id);
  });

  it("rejects an item change without modifying the item", async () => {
    const itemId = await seedItem();
    const proposed = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: {
        entityType: "item",
        entityId: itemId,
        changes: { name: "Renamed", weightKg: 5 },
      },
    });
    expect(proposed.statusCode).toBe(201);
    const id = proposed.json().id as string;

    const rejected = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${id}/reject`,
      headers: adminHeaders,
      payload: { note: "not approved" },
    });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json()).toMatchObject({
      id,
      status: "REJECTED",
      reviewedBy: reviewerId,
      reviewNote: "not approved",
    });
    expect(rejected.json().reviewedAt).toBeTruthy();

    const stored = await pool.query(`select name, weight_kg from mdm.item where id = $1`, [itemId]);
    expect(stored.rows[0]).toMatchObject({ name: "Box" });
    expect(Number(stored.rows[0]["weight_kg"])).toBe(1);

    const rejectAgain = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${id}/reject`,
      headers: adminHeaders,
      payload: {},
    });
    expect(rejectAgain.statusCode).toBe(409);
    const approveRejected = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${id}/approve`,
      headers: adminHeaders,
    });
    expect(approveRejected.statusCode).toBe(409);
    expect(auditRecords.map((record) => record.action)).toContain("change_request.reject");
  });

  it("applies carrier changes on approve and keeps pending if the entity disappears", async () => {
    const carrierId = await seedCarrier();
    const proposed = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "carrier", entityId: carrierId, changes: { serviceLevel: "EXPRESS" } },
    });
    expect(proposed.statusCode).toBe(201);
    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${proposed.json().id}/approve`,
      headers: adminHeaders,
    });
    expect(approved.statusCode).toBe(200);
    const carrier = await pool.query(`select service_level from mdm.carrier where id = $1`, [carrierId]);
    expect(carrier.rows[0]["service_level"]).toBe("EXPRESS");

    const itemId = await seedItem();
    const missingProposal = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "item", entityId: itemId, changes: { name: "Gone" } },
    });
    const missingId = missingProposal.json().id as string;
    await pool.query(`delete from mdm.item where id = $1`, [itemId]);
    const missingApprove = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${missingId}/approve`,
      headers: adminHeaders,
    });
    expect(missingApprove.statusCode).toBe(404);
    const status = await pool.query(`select status from mdm.change_request where id = $1`, [missingId]);
    expect(status.rows[0]["status"]).toBe("PENDING");
  });

  it("validates change request payloads and entity ownership", async () => {
    const customerId = await seedCustomer();
    const otherCustomer = await seedCustomer({ tenant: otherTenantId });
    const base = { entityType: "customer", entityId: customerId };

    const empty = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { ...base, changes: {} },
    });
    expect(empty.statusCode).toBe(400);
    const code = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { ...base, changes: { code: "CUS-2" } },
    });
    expect(code.statusCode).toBe(400);
    const sku = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "item", entityId: randomUUID(), changes: { sku: "SKU-2" } },
    });
    expect(sku.statusCode).toBe(400);
    const badEmail = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { ...base, changes: { email: "bad" } },
    });
    expect(badEmail.statusCode).toBe(400);
    const unknownType = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "warehouse", entityId: randomUUID(), changes: { name: "x" } },
    });
    expect(unknownType.statusCode).toBe(400);
    const unknownEntity = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "customer", entityId: randomUUID(), changes: { name: "x" } },
    });
    expect(unknownEntity.statusCode).toBe(404);
    const otherTenantEntity = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "customer", entityId: otherCustomer, changes: { name: "x" } },
    });
    expect(otherTenantEntity.statusCode).toBe(404);
    const badStatus = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/change-requests?status=DONE",
    });
    expect(badStatus.statusCode).toBe(400);
  });

  it("enforces permissions and tenant isolation", async () => {
    const customerId = await seedCustomer();
    const proposed = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "customer", entityId: customerId, changes: { name: "New" } },
    });
    expect(proposed.statusCode).toBe(201);
    const id = proposed.json().id as string;

    const noWrite = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      headers: { "x-test-permissions": "mdm:read" },
      payload: { entityType: "customer", entityId: customerId, changes: { name: "Nope" } },
    });
    expect(noWrite.statusCode).toBe(403);
    const noAdminApprove = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${id}/approve`,
    });
    expect(noAdminApprove.statusCode).toBe(403);
    const noAdminReject = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${id}/reject`,
      payload: {},
    });
    expect(noAdminReject.statusCode).toBe(403);
    const readList = await app.inject({
      method: "GET",
      url: "/api/v1/mdm/change-requests",
      headers: { "x-test-permissions": "mdm:read" },
    });
    expect(readList.statusCode).toBe(200);

    const otherCustomer = await seedCustomer({ tenant: otherTenantId });
    const otherRequest = randomUUID();
    await pool.query(
      `insert into mdm.change_request
         (id, tenant_id, entity_type, entity_id, changes, proposed_by)
       values ($1, $2, 'customer', $3, $4::jsonb, $5)`,
      [otherRequest, otherTenantId, otherCustomer, JSON.stringify({ name: "Other" }), randomUUID()],
    );
    const list = await app.inject({ method: "GET", url: "/api/v1/mdm/change-requests" });
    expect(list.json().items.map((item: { id: string }) => item.id)).not.toContain(otherRequest);
    const crossApprove = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${otherRequest}/approve`,
      headers: adminHeaders,
    });
    expect(crossApprove.statusCode).toBe(404);
    const crossReject = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${otherRequest}/reject`,
      headers: adminHeaders,
      payload: {},
    });
    expect(crossReject.statusCode).toBe(404);
    const unknown = await app.inject({
      method: "POST",
      url: `/api/v1/mdm/change-requests/${randomUUID()}/approve`,
      headers: adminHeaders,
    });
    expect(unknown.statusCode).toBe(404);
  });

  it("allows only one concurrent approval", async () => {
    const customerId = await seedCustomer();
    const proposed = await app.inject({
      method: "POST",
      url: "/api/v1/mdm/change-requests",
      payload: { entityType: "customer", entityId: customerId, changes: { name: "Concurrent" } },
    });
    const id = proposed.json().id as string;
    const approve = () =>
      app.inject({
        method: "POST",
        url: `/api/v1/mdm/change-requests/${id}/approve`,
        headers: adminHeaders,
      });
    const [first, second] = await Promise.all([approve(), approve()]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409]);
  });
});
