import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { Principal, Waybill } from "@logistics/contracts";
import {
  createFakeTransport,
  createTestPool,
  createTrackingContext,
  createTrackingTestApp,
  deleteTrackingTenantData,
  describeWithDb,
  prepareTrackingDatabase,
  sampleWaybill,
  waybillKey,
} from "./test-support.ts";

describeWithDb("tracking uuid path parameters", () => {
  const tenantId = randomUUID();
  const waybillNo = "WB-UUID-1";

  let pool: pg.Pool;
  let app: FastifyInstance;
  let principal: Principal;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTrackingDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  afterEach(async () => {
    await app.close();
    await deleteTrackingTenantData(pool, [tenantId]);
  });

  beforeEach(async () => {
    const waybills = new Map<string, Waybill>([[waybillKey(tenantId, waybillNo), sampleWaybill(tenantId, waybillNo)]]);
    const ctx = createTrackingContext({ pool, tenantId, transport: createFakeTransport(waybills) });
    app = await createTrackingTestApp({ ctx, getPrincipal: () => principal });

    principal = {
      userId: randomUUID(),
      tenantId,
      username: "staff",
      roles: ["staff"],
      permissions: ["tracking:read", "tracking:write"],
    };
  });

  async function expectNotFound(url: string, method: "GET" | "POST" | "DELETE", payload?: Record<string, unknown>) {
    const response = await app.inject({ method, url, ...(payload ? { payload } : {}) });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("NOT_FOUND");
    return response;
  }

  it("returns 404 instead of 500 for malformed exception ids", async () => {
    const get = await expectNotFound("/api/v1/tracking/exceptions/not-a-uuid", "GET");
    expect(get.json().error.message).toBe("exception not found");

    await expectNotFound("/api/v1/tracking/exceptions/not-a-uuid/claim", "POST", { status: "OPEN" });
    await expectNotFound("/api/v1/tracking/exceptions/not-a-uuid/actions", "POST", { action: "NOTE" });
  });

  it("returns 404 instead of 500 for malformed geofence ids", async () => {
    const response = await expectNotFound("/api/v1/tracking/geofences/not-a-uuid", "DELETE");
    expect(response.json().error.message).toBe("geofence not found");
  });

  it("returns 404 instead of 500 for malformed claim ids", async () => {
    const response = await expectNotFound("/api/v1/tracking/claims/not-a-uuid/resolve", "POST", {
      status: "ACCEPTED",
    });
    expect(response.json().error.message).toBe("claim not found");
  });

  it("returns 404 instead of 500 for malformed POD file ids", async () => {
    const response = await expectNotFound(`/api/v1/tracking/${waybillNo}/pods/not-a-uuid`, "GET");
    expect(response.json().error.message).toBe("pod not found");
  });

  it("rejects malformed ids before body validation", async () => {
    await expectNotFound("/api/v1/tracking/exceptions/not-a-uuid/claim", "POST", { status: "NOPE" });
    await expectNotFound("/api/v1/tracking/exceptions/not-a-uuid/actions", "POST", {});
    await expectNotFound("/api/v1/tracking/claims/not-a-uuid/resolve", "POST", { status: "OPEN" });
  });

  it("keeps valid but unknown uuids at 404", async () => {
    await expectNotFound(`/api/v1/tracking/exceptions/${randomUUID()}`, "GET");
    await expectNotFound("/api/v1/tracking/geofences/" + randomUUID(), "DELETE");
    await expectNotFound(`/api/v1/tracking/claims/${randomUUID()}/resolve`, "POST", { status: "ACCEPTED" });
    await expectNotFound(`/api/v1/tracking/${waybillNo}/pods/${randomUUID()}`, "GET");
  });

  it("still enforces route permissions for malformed ids", async () => {
    principal = { ...principal, permissions: [] };
    expect((await app.inject({ method: "GET", url: "/api/v1/tracking/exceptions/not-a-uuid" })).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/tracking/exceptions/not-a-uuid/actions",
          payload: { action: "NOTE" },
        })
      ).statusCode,
    ).toBe(403);
  });
});
