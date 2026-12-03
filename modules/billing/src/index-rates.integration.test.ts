import { randomUUID } from "node:crypto";
import type { Principal } from "@logistics/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBillingTestApp, createTestPool, deleteBillingTenantRows, prepareBillingDatabase } from "./test-database.ts";

const pool = createTestPool();
const tenantId = randomUUID();
const otherTenantId = randomUUID();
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

interface IndexRateResponse {
  id: string;
  name: string;
  period: string;
  percentBp: number;
}

beforeAll(async () => {
  if (!databaseReady) return;
  app = makeApp(staff);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  if (databaseReady) {
    await deleteBillingTenantRows(pool, "index_rate", [tenantId, otherTenantId]);
  }
  await pool.end();
});

describe.skipIf(!databaseReady)("index rate routes", () => {
  it("creates and lists index periods", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2026-12-01", percentBp: 1000 },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      name: "Fuel",
      period: "2026-12-01",
      percentBp: 1000,
    });

    const second = await app.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2026-11-01", percentBp: 800 },
    });
    expect(second.statusCode).toBe(201);

    const list = await app.inject({ method: "GET", url: "/api/v1/billing/index-rates" });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: IndexRateResponse[] }).items;
    expect(items.map((item) => item.period)).toEqual(["2026-12-01", "2026-11-01"]);
  });

  it("rejects duplicates and invalid percentages", async () => {
    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2026-12-01", percentBp: 1200 },
    });
    expect(duplicate.statusCode).toBe(409);

    for (const percentBp of [0, 10001]) {
      const invalid = await app.inject({
        method: "POST",
        url: "/api/v1/billing/index-rates",
        payload: { name: "Fuel", period: "2027-01-01", percentBp },
      });
      expect(invalid.statusCode).toBe(400);
    }

    const invalidDate = await app.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "not-a-date", percentBp: 1000 },
    });
    expect(invalidDate.statusCode).toBe(400);
  });

  it("requires billing:write and isolates tenants", async () => {
    const viewerApp = makeApp(viewer);
    await viewerApp.ready();
    const read = await viewerApp.inject({ method: "GET", url: "/api/v1/billing/index-rates" });
    expect(read.statusCode).toBe(200);
    const write = await viewerApp.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2027-02-01", percentBp: 1000 },
    });
    expect(write.statusCode).toBe(403);
    await viewerApp.close();

    const otherApp = makeApp({ ...staff, tenantId: otherTenantId });
    await otherApp.ready();
    const otherCreated = await otherApp.inject({
      method: "POST",
      url: "/api/v1/billing/index-rates",
      payload: { name: "Fuel", period: "2026-12-01", percentBp: 900 },
    });
    expect(otherCreated.statusCode).toBe(201);
    await otherApp.close();

    const own = await app.inject({ method: "GET", url: "/api/v1/billing/index-rates" });
    const ownIds = (own.json() as { items: IndexRateResponse[] }).items.map((item) => item.id);
    expect(ownIds).not.toContain((otherCreated.json() as IndexRateResponse).id);
  });
});
