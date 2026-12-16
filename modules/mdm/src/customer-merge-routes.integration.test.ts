import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  createMdmTestEnv,
  type AuditRecord,
  type MdmTestPortOverrides,
} from "./test-database.ts";

const env = await createMdmTestEnv();
const { pool, tenantId, otherTenantId, actorId, seedCustomer } = env;

type AppWithAudit = { app: FastifyInstance; auditRecords: AuditRecord[] };

async function mergeCustomer(
  app: FastifyInstance,
  sourceId: string,
  payload: unknown,
  headers?: Record<string, string>,
) {
  return app.inject({
    method: "POST",
    url: `/api/v1/mdm/customers/${sourceId}/merge`,
    ...(headers ? { headers } : {}),
    payload: payload as Record<string, unknown>,
  });
}

async function customerExists(id: string): Promise<boolean> {
  const { rows } = await pool.query(`select 1 from mdm.customer where id = $1`, [id]);
  return rows.length > 0;
}

describe.skipIf(!env.databaseReady)("mdm customer merge route", () => {
  afterEach(async () => { await env.cleanup(); });
  afterAll(async () => { await env.dispose(); });

  it("merges an unreferenced source into the target and records audit", async () => {
    const sourceId = await seedCustomer({ code: "CUS-MERGE-SRC", name: "Source" });
    const targetId = await seedCustomer({ code: "CUS-MERGE-TGT", name: "Target" });
    const versionId = randomUUID();
    await pool.query(
      `insert into mdm.customer_version
         (id, tenant_id, customer_id, version, code, name, effective_from, effective_to)
       values ($1, $2, $3, 1, 'CUS-MERGE-SRC', 'Source', '1970-01-01', null)`,
      [versionId, tenantId, sourceId],
    );

    const calls: Array<{ module: string; tenantId: string; customerId: string }> = [];
    const check = (module: string) => ({
      hasCustomerReferences: async (checkTenantId: string, customerId: string) => {
        calls.push({ module, tenantId: checkTenantId, customerId });
        return false;
      },
    });
    const ports: MdmTestPortOverrides = {
      orders: check("orders"),
      billing: check("billing"),
      stock: check("stock"),
      transport: check("transport"),
      tracking: check("tracking"),
      platform: check("platform"),
    };
    const { app, auditRecords } = (await env.start({ ports })) as AppWithAudit;

    const response = await mergeCustomer(app, sourceId, { targetCustomerId: targetId });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: targetId,
      code: "CUS-MERGE-TGT",
      name: "Target",
    });

    expect(await customerExists(sourceId)).toBe(false);
    const sourceVersions = await pool.query(
      `select count(*)::int as total from mdm.customer_version where customer_id = $1`,
      [sourceId],
    );
    expect(sourceVersions.rows[0]["total"]).toBe(0);
    expect(await customerExists(targetId)).toBe(true);

    expect(calls.map((call) => call.module).sort()).toEqual([
      "billing",
      "orders",
      "platform",
      "stock",
      "tracking",
      "transport",
    ]);
    for (const call of calls) {
      expect(call.tenantId).toBe(tenantId);
      expect(call.customerId).toBe(sourceId);
    }

    expect(auditRecords).toHaveLength(1);
    expect(auditRecords[0]).toMatchObject({
      tenantId,
      actorUserId: actorId,
      action: "customer.merge",
      entity: "customer",
      entityId: sourceId,
      data: { targetCustomerId: targetId },
    });

    const second = await mergeCustomer(app, sourceId, { targetCustomerId: targetId });
    expect(second.statusCode).toBe(404);
    expect(auditRecords).toHaveLength(1);
  });

  it("rejects merging a customer into itself", async () => {
    const sourceId = await seedCustomer();
    const { app, auditRecords } = (await env.start()) as AppWithAudit;

    const response = await mergeCustomer(app, sourceId, { targetCustomerId: sourceId });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
    expect(await customerExists(sourceId)).toBe(true);
    expect(auditRecords).toHaveLength(0);
  });

  it("returns 404 for unknown, cross-tenant or malformed customer ids", async () => {
    const sourceId = await seedCustomer({ name: "Owned source" });
    const targetId = await seedCustomer({ name: "Owned target" });
    const otherSourceId = await seedCustomer({ tenant: otherTenantId, name: "Other source" });
    const otherTargetId = await seedCustomer({ tenant: otherTenantId, name: "Other target" });
    const { app, auditRecords } = (await env.start()) as AppWithAudit;

    const cases = [
      { source: randomUUID(), payload: { targetCustomerId: targetId } },
      { source: sourceId, payload: { targetCustomerId: randomUUID() } },
      { source: otherSourceId, payload: { targetCustomerId: targetId } },
      { source: sourceId, payload: { targetCustomerId: otherTargetId } },
      { source: "not-a-uuid", payload: { targetCustomerId: targetId } },
      { source: sourceId, payload: { targetCustomerId: "not-a-uuid" } },
    ];
    for (const item of cases) {
      const response = await mergeCustomer(app, item.source, item.payload);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    }

    const missingTarget = await mergeCustomer(app, sourceId, {});
    expect(missingTarget.statusCode).toBe(400);
    const extraField = await mergeCustomer(app, sourceId, {
      targetCustomerId: targetId,
      extra: true,
    });
    expect(extraField.statusCode).toBe(400);

    expect(await customerExists(sourceId)).toBe(true);
    expect(await customerExists(targetId)).toBe(true);
    expect(auditRecords).toHaveLength(0);
  });

  const externalModules = [
    "orders", "billing", "stock", "transport", "tracking", "platform",
  ] as const;
  it.each(externalModules)(
    "blocks merge when %s reports customer references",
    async (moduleName) => {
      const sourceId = await seedCustomer();
      const targetId = await seedCustomer();
      const ports: MdmTestPortOverrides = {};
      ports[moduleName] = {
        hasCustomerReferences: async (checkTenantId: string, customerId: string) => {
          expect(checkTenantId).toBe(tenantId);
          expect(customerId).toBe(sourceId);
          return true;
        },
      };
      const { app, auditRecords } = (await env.start({ ports })) as AppWithAudit;

      const response = await mergeCustomer(app, sourceId, { targetCustomerId: targetId });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        error: {
          code: "CONFLICT",
          message: "customer has references and cannot be merged",
          details: { references: [moduleName] },
        },
      });
      expect(await customerExists(sourceId)).toBe(true);
      expect(await customerExists(targetId)).toBe(true);
      expect(auditRecords).toHaveLength(0);
    },
  );

  it.each(externalModules)(
    "fails closed when the %s reference check method is missing",
    async (moduleName) => {
      const sourceId = await seedCustomer();
      const targetId = await seedCustomer();
      const ports: MdmTestPortOverrides = {};
      ports[moduleName] = {};
      const { app, auditRecords } = (await env.start({ ports })) as AppWithAudit;

      const response = await mergeCustomer(app, sourceId, { targetCustomerId: targetId });
      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({
        error: {
          code: "UNPROCESSABLE",
          message: "customer reference check unavailable",
        },
      });
      expect(await customerExists(sourceId)).toBe(true);
      expect(await customerExists(targetId)).toBe(true);
      expect(auditRecords).toHaveLength(0);
    },
  );

  const internalReferences = [
    "customer_contact", "change_request", "address",
  ] as const;
  it.each(internalReferences)(
    "blocks merge when source has %s references",
    async (reference) => {
      const sourceId = await seedCustomer();
      const targetId = await seedCustomer();
      if (reference === "customer_contact") {
        await pool.query(
          `insert into mdm.customer_contact (id, tenant_id, customer_id, name)
           values ($1, $2, $3, 'Primary')`,
          [randomUUID(), tenantId, sourceId],
        );
      } else if (reference === "change_request") {
        await pool.query(
          `insert into mdm.change_request
             (id, tenant_id, entity_type, entity_id, changes, status, proposed_by)
           values ($1, $2, 'customer', $3, $4::jsonb, 'REJECTED', $5)`,
          [randomUUID(), tenantId, sourceId, JSON.stringify({ name: "New" }), randomUUID()],
        );
      } else {
        await pool.query(
          `insert into mdm.address
             (id, tenant_id, owner_type, owner_id, label, line1, city, country)
           values ($1, $2, 'customer', $3, 'HQ', '1 Road', 'Shanghai', 'CN')`,
          [randomUUID(), tenantId, sourceId],
        );
      }
      const { app, auditRecords } = (await env.start()) as AppWithAudit;

      const response = await mergeCustomer(app, sourceId, { targetCustomerId: targetId });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        error: {
          code: "CONFLICT",
          message: "customer has references and cannot be merged",
          details: { references: [reference] },
        },
      });
      expect(await customerExists(sourceId)).toBe(true);
      expect(await customerExists(targetId)).toBe(true);
      expect(auditRecords).toHaveLength(0);
    },
  );

  it("requires authentication and mdm:write permission", async () => {
    const sourceId = await seedCustomer();
    const targetId = await seedCustomer();
    const { app, auditRecords } = (await env.start()) as AppWithAudit;

    const unauthenticated = await mergeCustomer(
      app,
      sourceId,
      { targetCustomerId: targetId },
      { "x-test-anonymous": "true" },
    );
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json()).toMatchObject({ error: { code: "UNAUTHORIZED" } });

    const readOnly = await mergeCustomer(
      app,
      sourceId,
      { targetCustomerId: targetId },
      { "x-test-permissions": "mdm:read" },
    );
    expect(readOnly.statusCode).toBe(403);
    expect(readOnly.json()).toMatchObject({ error: { code: "FORBIDDEN" } });

    expect(await customerExists(sourceId)).toBe(true);
    expect(auditRecords).toHaveLength(0);
  });
});
