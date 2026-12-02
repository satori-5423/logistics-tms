import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { Permission, Principal } from "@logistics/contracts";
import {
  createTestPool,
  createTransportTestApp,
  deleteTransportTenantData,
  describeWithDb,
  insertWaybillRow,
  prepareTransportDatabase,
} from "./test-support.ts";

describeWithDb("late delivery window report", () => {
  const tenantId = randomUUID();
  let permissions: Permission[] = ["transport:read"];
  const principal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "late-window-test",
    roles: ["staff"],
    permissions: [],
  };

  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTransportDatabase(pool);
  });

  beforeEach(async () => {
    permissions = ["transport:read"];
    app = await createTransportTestApp({
      pool,
      getPrincipal: () => ({ ...principal, permissions }),
    });
  });

  afterEach(async () => {
    await app.close();
    await deleteTransportTenantData(pool, tenantId);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(status: string, scopeTenantId = tenantId): Promise<string> {
    const row = await insertWaybillRow(pool, scopeTenantId, {
      waybillNo: `WB-LATE-${randomUUID().slice(0, 10)}`,
      status,
    });
    return row.waybillNo;
  }

  async function insertWindow(
    waybillNo: string,
    startsAt: string,
    endsAt: string,
    scopeTenantId = tenantId,
  ): Promise<void> {
    await pool.query(
      `insert into transport.delivery_window (id, tenant_id, waybill_no, starts_at, ends_at)
       values ($1, $2, $3, $4, $5)`,
      [randomUUID(), scopeTenantId, waybillNo, startsAt, endsAt],
    );
  }

  async function report(asOf?: string) {
    const url = asOf
      ? `/api/v1/transport/delivery-windows/late?asOf=${encodeURIComponent(asOf)}`
      : "/api/v1/transport/delivery-windows/late";
    return app.inject({ method: "GET", url });
  }

  it("reports open waybills whose window has closed", async () => {
    const late = await insertWaybill("IN_TRANSIT");
    await insertWindow(late, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z");

    const delivered = await insertWaybill("DELIVERED");
    await insertWindow(delivered, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z");

    const cancelled = await insertWaybill("CANCELLED");
    await insertWindow(cancelled, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z");

    const future = await insertWaybill("IN_TRANSIT");
    await insertWindow(future, "2026-12-11T13:00:00Z", "2026-12-11T14:00:00Z");

    const response = await report("2026-12-11T11:00:00Z");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      asOf: "2026-12-11T11:00:00Z",
      items: [
        {
          waybillNo: late,
          windowStart: "2026-12-11T09:00:00.000Z",
          windowEnd: "2026-12-11T10:00:00.000Z",
          status: "IN_TRANSIT",
          minutesLate: 60,
        },
      ],
    });
  });

  it("treats the window end as on time and rounds later seconds up to a minute", async () => {
    const waybillNo = await insertWaybill("OUT_FOR_DELIVERY");
    await insertWindow(waybillNo, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z");

    const boundary = await report("2026-12-11T10:00:00Z");
    expect(boundary.json().items).toEqual([]);

    const oneSecond = await report("2026-12-11T10:00:01Z");
    expect(oneSecond.json().items).toEqual([
      expect.objectContaining({ waybillNo, minutesLate: 1 }),
    ]);
  });

  it("orders the report by minutes late descending", async () => {
    const older = await insertWaybill("IN_TRANSIT");
    await insertWindow(older, "2026-12-11T07:00:00Z", "2026-12-11T08:00:00Z");
    const newer = await insertWaybill("PICKED_UP");
    await insertWindow(newer, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z");

    const response = await report("2026-12-11T11:00:00Z");
    expect(response.json().items.map((item: { waybillNo: string; minutesLate: number }) => [item.waybillNo, item.minutesLate])).toEqual([
      [older, 180],
      [newer, 60],
    ]);
  });

  it("only considers windows that ended before asOf", async () => {
    const waybillNo = await insertWaybill("IN_TRANSIT");
    await insertWindow(waybillNo, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z");

    const early = await report("2026-12-11T09:30:00Z");
    expect(early.json().items).toEqual([]);
  });

  it("defaults asOf to now", async () => {
    const waybillNo = await insertWaybill("IN_TRANSIT");
    const now = Date.now();
    await insertWindow(
      waybillNo,
      new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      new Date(now - 60 * 60 * 1000).toISOString(),
    );

    const response = await report();
    expect(response.statusCode).toBe(200);
    const [item] = response.json().items;
    expect(item.waybillNo).toBe(waybillNo);
    expect(item.minutesLate).toBeGreaterThanOrEqual(59);
    expect(item.minutesLate).toBeLessThanOrEqual(61);
    expect(new Date(response.json().asOf).getTime()).toBeGreaterThan(now - 1000);
  });

  it("does not report other tenants' windows and ignores orphan windows", async () => {
    const otherTenantId = randomUUID();
    const otherWaybillNo = await insertWaybill("IN_TRANSIT", otherTenantId);
    await insertWindow(otherWaybillNo, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z", otherTenantId);

    // A window whose waybill does not exist must not appear either.
    await insertWindow(`WB-GONE-${randomUUID().slice(0, 8)}`, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z");

    const response = await report("2026-12-11T11:00:00Z");
    expect(response.json().items).toEqual([]);

    await pool.query(`delete from transport.delivery_window where tenant_id = $1`, [otherTenantId]);
    await pool.query(`delete from transport.waybill where tenant_id = $1`, [otherTenantId]);
  });

  it("requires transport:read", async () => {
    permissions = [];
    expect((await report("2026-12-11T11:00:00Z")).statusCode).toBe(403);
  });
});
