import { randomUUID } from "node:crypto";
import type { Principal } from "@logistics/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBillingTestApp, createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

const pool = createTestPool();
const tenantId = randomUUID();
const otherTenantId = randomUUID();
let app: FastifyInstance;
const auditActions: string[] = [];

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const reader: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "staff",
  roles: ["staff"],
  permissions: ["billing:read"],
};

const outsider: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "viewer",
  roles: ["staff"],
  permissions: [],
};

const databaseReady = await prepareBillingDatabase(pool);

function makeApp(principal: Principal): FastifyInstance {
  return createBillingTestApp(pool, principal, {
    tenantId,
    clock: () => new Date("2026-12-12T10:00:00.000Z"),
    auditActions,
  });
}

interface RuleResponse {
  id: string;
  name: string;
  basis: string;
  active: boolean;
  createdAt: string;
}

interface PreviewResponse {
  ruleId: string;
  basis: string;
  currency: string;
  totalAmount: number;
  totalWeight: number;
  remainderUnits: number;
  rows: Array<{ id: string; weight: number; amount: number }>;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await deleteBillingTenantRows(pool, "cost_allocation_rule", [tenantId, otherTenantId]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("billing cost allocation", () => {
  it("creates, lists and archives rules", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "Weight based", basis: "WEIGHT" },
    });
    expect(created.statusCode).toBe(201);
    const rule = created.json() as RuleResponse;
    expect(rule).toMatchObject({ name: "Weight based", basis: "WEIGHT", active: true });
    expect(auditActions).toContain("cost_allocation_rule.create");

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/billing/cost-allocation-rules",
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: RuleResponse[] }).items).toHaveLength(1);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "Weight based", basis: "VOLUME" },
    });
    expect(duplicate.statusCode).toBe(409);

    const archived = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/cost-allocation-rules/${rule.id}/archive`,
    });
    expect(archived.statusCode).toBe(200);
    expect((archived.json() as RuleResponse).active).toBe(false);
    expect(auditActions).toContain("cost_allocation_rule.archive");

    const missing = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/cost-allocation-rules/${randomUUID()}/archive`,
    });
    expect(missing.statusCode).toBe(404);
  });

  it("validates rule input", async () => {
    const unknownBasis = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "Bad", basis: "DISTANCE" },
    });
    expect(unknownBasis.statusCode).toBe(400);

    const emptyName = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "   ", basis: "WEIGHT" },
    });
    expect(emptyName.statusCode).toBe(400);
  });

  it("previews an allocation and guarantees the row total", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "Piece based", basis: "PIECE" },
    });
    const rule = created.json() as RuleResponse;

    const preview = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation/preview",
      payload: {
        ruleId: rule.id,
        totalAmount: 100,
        currency: "cny",
        rows: [
          { id: "row-a", weightKg: 0, volumeM3: 0, pieces: 1 },
          { id: "row-b", weightKg: 0, volumeM3: 0, pieces: 1 },
          { id: "row-c", weightKg: 0, volumeM3: 0, pieces: 1 },
        ],
      },
    });
    expect(preview.statusCode).toBe(200);
    const body = preview.json() as PreviewResponse;
    expect(body).toMatchObject({ ruleId: rule.id, basis: "PIECE", currency: "CNY", totalAmount: 100 });
    expect(body.rows.map((row) => row.amount)).toEqual([34, 33, 33]);
    expect(body.remainderUnits).toBe(1);
    expect(body.rows.reduce((sum, row) => sum + row.amount, 0)).toBe(100);
  });

  it("returns 422 for missing rules, archived rules and zero weights", async () => {
    const unknownRule = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation/preview",
      payload: {
        ruleId: randomUUID(),
        totalAmount: 100,
        currency: "CNY",
        rows: [{ id: "a", weightKg: 1, volumeM3: 0, pieces: 1 }],
      },
    });
    expect(unknownRule.statusCode).toBe(422);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "Archived", basis: "WEIGHT" },
    });
    const rule = created.json() as RuleResponse;
    await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/cost-allocation-rules/${rule.id}/archive`,
    });
    const archivedRule = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation/preview",
      payload: {
        ruleId: rule.id,
        totalAmount: 100,
        currency: "CNY",
        rows: [{ id: "a", weightKg: 1, volumeM3: 0, pieces: 1 }],
      },
    });
    expect(archivedRule.statusCode).toBe(422);

    const active = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "Zero check", basis: "WEIGHT" },
    });
    const activeRule = active.json() as RuleResponse;
    const zeroWeights = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation/preview",
      payload: {
        ruleId: activeRule.id,
        totalAmount: 100,
        currency: "CNY",
        rows: [
          { id: "a", weightKg: 0, volumeM3: 0, pieces: 0 },
          { id: "b", weightKg: 0, volumeM3: 0, pieces: 0 },
        ],
      },
    });
    expect(zeroWeights.statusCode).toBe(422);
  });

  it("rejects invalid preview input and isolates tenants", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "Volume", basis: "VOLUME" },
    });
    const rule = created.json() as RuleResponse;

    const negative = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation/preview",
      payload: {
        ruleId: rule.id,
        totalAmount: -1,
        currency: "CNY",
        rows: [{ id: "a", weightKg: 1, volumeM3: 1, pieces: 1 }],
      },
    });
    expect(negative.statusCode).toBe(400);

    const duplicateIds = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation/preview",
      payload: {
        ruleId: rule.id,
        totalAmount: 100,
        currency: "CNY",
        rows: [
          { id: "a", weightKg: 1, volumeM3: 1, pieces: 1 },
          { id: "a", weightKg: 2, volumeM3: 2, pieces: 2 },
        ],
      },
    });
    expect(duplicateIds.statusCode).toBe(400);

    await pool.query(
      `insert into billing.cost_allocation_rule (id, tenant_id, name, basis)
       values ($1, $2, 'Foreign', 'WEIGHT')`,
      [randomUUID(), otherTenantId],
    );
    const { rows } = await pool.query<{ id: string }>(
      `select id from billing.cost_allocation_rule where tenant_id = $1`,
      [otherTenantId],
    );
    const crossTenant = await app.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation/preview",
      payload: {
        ruleId: rows[0]!.id,
        totalAmount: 100,
        currency: "CNY",
        rows: [{ id: "a", weightKg: 1, volumeM3: 1, pieces: 1 }],
      },
    });
    expect(crossTenant.statusCode).toBe(422);
  });

  it("requires billing permissions", async () => {
    const readerApp = makeApp(reader);
    await readerApp.ready();
    const list = await readerApp.inject({
      method: "GET",
      url: "/api/v1/billing/cost-allocation-rules",
    });
    expect(list.statusCode).toBe(200);
    const create = await readerApp.inject({
      method: "POST",
      url: "/api/v1/billing/cost-allocation-rules",
      payload: { name: "Nope", basis: "WEIGHT" },
    });
    expect(create.statusCode).toBe(403);
    await readerApp.close();

    const outsiderApp = makeApp(outsider);
    await outsiderApp.ready();
    const forbidden = await outsiderApp.inject({
      method: "GET",
      url: "/api/v1/billing/cost-allocation-rules",
    });
    expect(forbidden.statusCode).toBe(403);
    await outsiderApp.close();
  });
});
