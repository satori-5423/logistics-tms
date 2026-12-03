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

describeWithDb("waybill SLA report", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-SLA-1";

  let pool: pg.Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybill: Waybill;
  let now: Date;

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
    now = new Date("2026-12-10T00:00:00.000Z");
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
    const ctx = createTrackingContext({ pool, tenantId, transport, clock: { now: () => now } });
    app = await createTrackingTestApp({ ctx, getPrincipal: () => principal });
  });

  async function insertDelivered(occurredAt: string): Promise<void> {
    await pool.query(
      `insert into tracking.event (id, tenant_id, waybill_no, status, location, note, occurred_at)
       values ($1, $2, $3, 'DELIVERED', null, null, $4)`,
      [randomUUID(), tenantId, waybillNo, occurredAt],
    );
  }

  async function sla(no = waybillNo) {
    return app.inject({ method: "GET", url: `/api/v1/tracking/${no}/sla` });
  }

  it("reports an on-time delivery", async () => {
    waybill.status = "DELIVERED";
    await insertDelivered("2026-12-15T10:00:00.000Z");

    const response = await sla();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      waybillNo,
      expectedDate: "2026-12-15",
      deliveredAt: "2026-12-15T10:00:00.000Z",
      breached: false,
      hoursLate: 0,
    });
  });

  it("uses the Asia/Shanghai end of day as the deadline", async () => {
    waybill.status = "DELIVERED";
    await insertDelivered("2026-12-15T15:59:59.999Z");

    const response = await sla();
    expect(response.json()).toMatchObject({ breached: false, hoursLate: 0 });
  });

  it("flags a delivery after the Asia/Shanghai end of day", async () => {
    waybill.status = "DELIVERED";
    await insertDelivered("2026-12-15T16:00:00.000Z");

    const response = await sla();
    expect(response.json()).toMatchObject({ breached: true, hoursLate: 0 });
  });

  it("reports a late delivery with hours past the deadline", async () => {
    waybill.status = "DELIVERED";
    await insertDelivered("2026-12-17T12:00:00.000Z");

    const response = await sla();
    expect(response.json()).toMatchObject({ breached: true, hoursLate: 44 });
  });

  it("uses the current time while the waybill is not delivered yet", async () => {
    now = new Date("2026-12-14T00:00:00.000Z");
    const response = await sla();
    expect(response.json()).toEqual({
      waybillNo,
      expectedDate: "2026-12-15",
      deliveredAt: null,
      breached: false,
      hoursLate: 0,
    });
  });

  it("flags an undelivered waybill past the deadline", async () => {
    now = new Date("2026-12-18T00:00:00.000Z");
    const response = await sla();
    expect(response.json()).toMatchObject({ deliveredAt: null, breached: true, hoursLate: 56 });
  });

  it("returns no breach when the waybill has no expected date", async () => {
    waybill.estimatedDelivery = null;
    waybill.status = "DELIVERED";
    await insertDelivered("2026-12-15T10:00:00.000Z");

    const response = await sla();
    expect(response.json()).toEqual({
      waybillNo,
      expectedDate: null,
      deliveredAt: "2026-12-15T10:00:00.000Z",
      breached: false,
      hoursLate: null,
    });
  });

  it("ignores an unparseable expected date", async () => {
    waybill.estimatedDelivery = "soon";
    const response = await sla();
    expect(response.json()).toMatchObject({ expectedDate: "soon", breached: false, hoursLate: null });
  });

  it("returns 404 for unknown and other-tenant waybills", async () => {
    expect((await sla("WB-MISSING")).statusCode).toBe(404);
    principal = { ...principal, tenantId: otherTenantId };
    expect((await sla()).statusCode).toBe(404);
  });

  it("requires tracking:read", async () => {
    principal = { ...principal, permissions: ["tracking:write"] };
    expect((await sla()).statusCode).toBe(403);
  });
});
