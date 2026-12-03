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

describeWithDb("waybill ETA", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-ETA-1";

  let pool: pg.Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybill: Waybill;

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
    principal = {
      userId: randomUUID(),
      tenantId,
      username: "warehouse",
      roles: ["warehouse"],
      permissions: ["tracking:read"],
    };
    waybill = sampleWaybill(tenantId, waybillNo, { estimatedDelivery: "2026-12-15" });
    const waybills = new Map([[waybillKey(tenantId, waybillNo), waybill]]);
    const transport = createFakeTransport(waybills);
    const ctx = createTrackingContext({ pool, tenantId, transport });
    app = await createTrackingTestApp({ ctx, getPrincipal: () => principal });
  });

  async function insertEvent(status: string, occurredAt: string): Promise<void> {
    await pool.query(
      `insert into tracking.event (id, tenant_id, waybill_no, status, location, note, occurred_at)
       values ($1, $2, $3, $4, null, null, $5)`,
      [randomUUID(), tenantId, waybillNo, status, occurredAt],
    );
  }

  async function eta(no = waybillNo) {
    return app.inject({ method: "GET", url: `/api/v1/tracking/${no}/eta` });
  }

  it("uses the latest delivery event for delivered waybills", async () => {
    waybill.status = "DELIVERED";
    await insertEvent("DELIVERED", "2026-12-14T09:00:00.000Z");
    await insertEvent("DELIVERED", "2026-12-14T11:30:00.000Z");

    const response = await eta();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      waybillNo,
      eta: "2026-12-14T11:30:00.000Z",
      basis: "DELIVERED",
    });
  });

  it("falls back to the transport estimate when a delivered waybill has no event", async () => {
    waybill.status = "DELIVERED";

    const response = await eta();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ waybillNo, eta: "2026-12-15", basis: "ESTIMATE" });
  });

  it("uses the transport estimate for waybills in transit", async () => {
    const response = await eta();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ waybillNo, eta: "2026-12-15", basis: "ESTIMATE" });
  });

  it("returns an unknown forecast without an estimate", async () => {
    waybill.estimatedDelivery = null;

    const response = await eta();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ waybillNo, eta: null, basis: "UNKNOWN" });
  });

  it("returns 404 for unknown waybills", async () => {
    const response = await eta("WB-MISSING");
    expect(response.statusCode).toBe(404);
  });

  it("keeps waybills inside the tenant", async () => {
    principal = { ...principal, tenantId: otherTenantId };
    const response = await eta();
    expect(response.statusCode).toBe(404);
  });

  it("requires tracking:read", async () => {
    principal = { ...principal, permissions: ["tracking:write"] };
    const response = await eta();
    expect(response.statusCode).toBe(403);
  });
});
