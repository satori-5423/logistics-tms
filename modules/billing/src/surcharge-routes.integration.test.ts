import { randomUUID } from "node:crypto";
import type { Principal } from "@logistics/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createBillingTestApp, createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

const pool = createTestPool();
const tenantId = randomUUID();
const customerId = randomUUID();
let app: FastifyInstance;

const staff: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "finance",
  roles: ["finance"],
  permissions: ["billing:read", "billing:write"],
};

const viewer: Principal = {
  userId: randomUUID(),
  tenantId,
  username: "staff",
  roles: ["staff"],
  permissions: ["billing:read"],
};

const databaseReady = await prepareBillingDatabase(pool);

function makeApp(principal: Principal): FastifyInstance {
  return createBillingTestApp(pool, principal, { tenantId });
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterEach(async () => {
  if (!databaseReady) return;
  await deleteBillingTenantRows(pool, "surcharge_rule", tenantId);
});

afterAll(async () => {
  await app?.close();
  await pool.end();
});

describe.skipIf(!databaseReady)("surcharge rule routes", () => {
  it("creates, lists and archives rules", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: {
        customerId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 1000, currency: "USD" },
        validFrom: "2026-12-01",
        validTo: "2026-12-31",
        note: "Fuel surcharge",
      },
    });
    expect(created.statusCode).toBe(201);
    const rule = created.json() as {
      id: string;
      customerId: string;
      originCity: string;
      amount: { amount: number; currency: string };
      active: boolean;
      note: string;
    };
    expect(rule.customerId).toBe(customerId);
    expect(rule.originCity).toBe("Shanghai");
    expect(rule.amount).toEqual({ amount: 1000, currency: "USD" });
    expect(rule.active).toBe(true);

    const list = await app.inject({ method: "GET", url: "/api/v1/billing/surcharge-rules" });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: unknown[] }).items).toHaveLength(1);

    const archived = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/surcharge-rules/${rule.id}/archive`,
    });
    expect(archived.statusCode).toBe(200);
    expect((archived.json() as { active: boolean }).active).toBe(false);

    const missing = await app.inject({
      method: "PATCH",
      url: `/api/v1/billing/surcharge-rules/${randomUUID()}/archive`,
    });
    expect(missing.statusCode).toBe(404);
  });

  it("validates dates and amounts and requires billing:write", async () => {
    const badDates = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: {
        amount: { amount: 1000, currency: "CNY" },
        validFrom: "2026-12-31",
        validTo: "2026-12-01",
        note: "Bad dates",
      },
    });
    expect(badDates.statusCode).toBe(400);

    const badAmount = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { amount: { amount: 0, currency: "CNY" }, note: "Zero" },
    });
    expect(badAmount.statusCode).toBe(400);

    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const forbidden = await viewerApp.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { amount: { amount: 100, currency: "CNY" }, note: "Denied" },
    });
    expect(forbidden.statusCode).toBe(403);
    await viewerApp.close();
  });

  it("validates fixed and percent rule combinations", async () => {
    const cases: Array<{ payload: Record<string, unknown>; status: number }> = [
      {
        payload: { amount: { amount: 100, currency: "CNY" }, percentBp: 500, note: "Bad" },
        status: 400,
      },
      {
        payload: { kind: "FIXED", indexName: "Fuel", amount: { amount: 100, currency: "CNY" }, note: "Bad" },
        status: 400,
      },
      {
        payload: { kind: "PERCENT", amount: { amount: 100, currency: "CNY" }, note: "Bad" },
        status: 400,
      },
      {
        payload: { kind: "PERCENT", note: "Missing percent" },
        status: 400,
      },
      {
        payload: { kind: "PERCENT", percentBp: 500, indexName: "Fuel", note: "Both" },
        status: 400,
      },
      {
        payload: { kind: "PERCENT", percentBp: 0, note: "Zero" },
        status: 400,
      },
      {
        payload: { kind: "OTHER", amount: { amount: 100, currency: "CNY" }, note: "Unknown" },
        status: 400,
      },
    ];
    for (const entry of cases) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/billing/surcharge-rules",
        payload: entry.payload,
      });
      expect(response.statusCode, JSON.stringify(entry.payload)).toBe(entry.status);
    }

    const percent = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { kind: "PERCENT", percentBp: 1250, note: "Fuel percent" },
    });
    expect(percent.statusCode).toBe(201);
    expect(percent.json()).toMatchObject({
      kind: "PERCENT",
      amount: null,
      percentBp: 1250,
      indexName: null,
    });

    const indexed = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { kind: "PERCENT", indexName: "Fuel", note: "Fuel index" },
    });
    expect(indexed.statusCode).toBe(201);
    expect(indexed.json()).toMatchObject({
      kind: "PERCENT",
      amount: null,
      percentBp: null,
      indexName: "Fuel",
    });

    const fixed = await app.inject({
      method: "POST",
      url: "/api/v1/billing/surcharge-rules",
      payload: { amount: { amount: 700, currency: "CNY" }, note: "Fixed" },
    });
    expect(fixed.statusCode).toBe(201);
    expect(fixed.json()).toMatchObject({
      kind: "FIXED",
      amount: { amount: 700, currency: "CNY" },
      percentBp: null,
      indexName: null,
    });
  });
});
