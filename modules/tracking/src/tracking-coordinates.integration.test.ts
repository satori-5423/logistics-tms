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

describeWithDb("tracking event coordinates", () => {
  const tenantId = randomUUID();
  const waybillNo = "WB-GEO-1";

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
      permissions: ["tracking:read", "tracking:write"],
    };
    waybill = sampleWaybill(tenantId, waybillNo);
    const waybills = new Map([[waybillKey(tenantId, waybillNo), waybill]]);
    const transport = createFakeTransport(waybills);
    const ctx = createTrackingContext({ pool, tenantId, transport });
    app = await createTrackingTestApp({ ctx, getPrincipal: () => principal });
  });

  it("stores and returns coordinates for an authenticated read", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      payload: { waybillNo, status: "IN_TRANSIT", latitude: 31.2304, longitude: 121.4737 },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ latitude: 31.2304, longitude: 121.4737 });

    const detail = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}` });
    expect(detail.statusCode).toBe(200);
    const events = (detail.json() as { events: Array<Record<string, unknown>> }).events;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ latitude: 31.2304, longitude: 121.4737 });
  });

  it("accepts the coordinate bounds", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      payload: { waybillNo, status: "IN_TRANSIT", latitude: -90, longitude: 180 },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ latitude: -90, longitude: 180 });
  });

  it("keeps events without coordinates compatible", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      payload: { waybillNo, status: "IN_TRANSIT" },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ latitude: null, longitude: null });

    const detail = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}` });
    const events = (detail.json() as { events: Array<Record<string, unknown>> }).events;
    expect(events[0]).toMatchObject({ latitude: null, longitude: null });
  });

  it("reads rows written before the migration as null coordinates", async () => {
    await pool.query(
      `insert into tracking.event (id, tenant_id, waybill_no, status, location, note, occurred_at)
       values ($1, $2, $3, 'PICKED_UP', null, null, now())`,
      [randomUUID(), tenantId, waybillNo],
    );
    const detail = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}` });
    expect(detail.statusCode).toBe(200);
    const events = (detail.json() as { events: Array<Record<string, unknown>> }).events;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ latitude: null, longitude: null });
  });

  it("rejects out of range coordinates", async () => {
    const latitude = await app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      payload: { waybillNo, status: "IN_TRANSIT", latitude: 91, longitude: 0 },
    });
    expect(latitude.statusCode).toBe(400);
    expect(latitude.json().error.code).toBe("VALIDATION_FAILED");

    const longitude = await app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      payload: { waybillNo, status: "IN_TRANSIT", latitude: 0, longitude: -181 },
    });
    expect(longitude.statusCode).toBe(400);

    const { rows } = await pool.query(`select count(*)::int as count from tracking.event where tenant_id = $1`, [
      tenantId,
    ]);
    expect((rows[0] as { count: number }).count).toBe(0);
  });

  it("never exposes coordinates on the public tracking endpoint", async () => {
    await app.inject({
      method: "POST",
      url: "/api/v1/tracking/events",
      payload: { waybillNo, status: "IN_TRANSIT", latitude: 31.2304, longitude: 121.4737 },
    });

    const publicResponse = await app.inject({ method: "GET", url: `/api/v1/public/tracking/${waybillNo}` });
    expect(publicResponse.statusCode).toBe(200);
    const events = (publicResponse.json() as { events: Array<Record<string, unknown>> }).events;
    expect(events).toHaveLength(1);
    expect(events[0]).not.toHaveProperty("latitude");
    expect(events[0]).not.toHaveProperty("longitude");
    expect(events[0]).toMatchObject({ status: "IN_TRANSIT", note: null });

    const staffResponse = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}` });
    const staffEvents = (staffResponse.json() as { events: Array<Record<string, unknown>> }).events;
    expect(staffEvents[0]).toMatchObject({ latitude: 31.2304, longitude: 121.4737 });
  });
});
