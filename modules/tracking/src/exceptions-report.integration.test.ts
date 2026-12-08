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

describeWithDb("exception report", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();

  let pool: pg.Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybills: Map<string, Waybill>;

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTrackingDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  afterEach(async () => {
    await app.close();
    await deleteTrackingTenantData(pool, [tenantId, otherTenantId]);
  });

  beforeEach(async () => {
    waybills = new Map([
      [
        waybillKey(tenantId, "WB-R1"),
        sampleWaybill(tenantId, "WB-R1", { customerId: customerA, carrierName: "SF" }),
      ],
      [
        waybillKey(tenantId, "WB-R2"),
        sampleWaybill(tenantId, "WB-R2", { customerId: customerB, carrierName: "SF" }),
      ],
      [
        waybillKey(tenantId, "WB-R3"),
        sampleWaybill(tenantId, "WB-R3", { customerId: customerA, carrierName: "DHL" }),
      ],
    ]);
    const transport = createFakeTransport(waybills);
    const ctx = createTrackingContext({ pool, tenantId, transport });
    app = await createTrackingTestApp({ ctx, getPrincipal: () => principal });

    principal = {
      userId: randomUUID(),
      tenantId,
      username: "staff",
      roles: ["staff"],
      permissions: ["tracking:read"],
    };
  });

  async function insertException(
    waybillNo: string,
    reason: string,
    openedAt: string,
    tenant = tenantId,
  ): Promise<void> {
    await pool.query(
      `insert into tracking.exception (id, tenant_id, waybill_no, reason, status, opened_at)
       values ($1, $2, $3, $4, 'RESOLVED', $5)`,
      [randomUUID(), tenant, waybillNo, reason, openedAt],
    );
  }

  async function report(query = "") {
    return app.inject({ method: "GET", url: `/api/v1/tracking/exceptions/report${query}` });
  }

  interface ReportBody {
    from: string | null;
    to: string | null;
    groupBy: string;
    total: number;
    rows: Array<{ key: string | null; count: number }>;
  }

  it("groups by reason by default", async () => {
    await insertException("WB-R1", "DELIVERY_EXCEPTION", "2026-12-10T01:00:00.000Z");
    await insertException("WB-R2", "DELIVERY_EXCEPTION", "2026-12-10T02:00:00.000Z");
    await insertException("WB-R3", "DAMAGE", "2026-12-10T03:00:00.000Z");

    const response = await report();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      from: null,
      to: null,
      groupBy: "reason",
      total: 3,
      rows: [
        { key: "DELIVERY_EXCEPTION", count: 2 },
        { key: "DAMAGE", count: 1 },
      ],
    });
  });

  it("groups by customer with a null bucket for unresolvable waybills", async () => {
    await insertException("WB-R1", "DAMAGE", "2026-12-10T01:00:00.000Z");
    await insertException("WB-R1", "LOSS", "2026-12-10T02:00:00.000Z");
    await insertException("WB-R2", "DAMAGE", "2026-12-10T03:00:00.000Z");
    await insertException("WB-UNKNOWN", "DAMAGE", "2026-12-10T04:00:00.000Z");

    const response = await report("?groupBy=customer");
    expect(response.statusCode).toBe(200);
    const body = response.json() as ReportBody;
    expect(body.groupBy).toBe("customer");
    expect(body.total).toBe(4);
    expect(body.rows).toEqual([
      { key: customerA, count: 2 },
      { key: customerB, count: 1 },
      { key: null, count: 1 },
    ]);
  });

  it("groups by carrier by waybill snapshot and keeps the null bucket last", async () => {
    await insertException("WB-R1", "DAMAGE", "2026-12-10T01:00:00.000Z");
    await insertException("WB-R2", "DAMAGE", "2026-12-10T02:00:00.000Z");
    await insertException("WB-R3", "LOSS", "2026-12-10T03:00:00.000Z");
    await insertException("WB-R3", "LOSS", "2026-12-10T04:00:00.000Z");
    await insertException("WB-UNKNOWN", "DAMAGE", "2026-12-10T05:00:00.000Z");

    const response = await report("?groupBy=carrier");
    expect(response.json()).toMatchObject({
      groupBy: "carrier",
      total: 5,
      rows: [
        { key: "DHL", count: 2 },
        { key: "SF", count: 2 },
        { key: null, count: 1 },
      ],
    });
  });

  it("uses a deterministic key tie break for equal counts", async () => {
    await insertException("WB-R1", "B_REASON", "2026-12-10T01:00:00.000Z");
    await insertException("WB-R1", "A_REASON", "2026-12-10T02:00:00.000Z");

    const first = (await report()).json() as ReportBody;
    const second = (await report()).json() as ReportBody;
    expect(first.rows.map((row) => row.key)).toEqual(["A_REASON", "B_REASON"]);
    expect(second.rows).toEqual(first.rows);
  });

  it("filters by Asia/Shanghai business days inclusively", async () => {
    await insertException("WB-R1", "EARLY", "2026-12-14T15:59:59.999Z");
    await insertException("WB-R1", "LATE", "2026-12-14T16:00:00.000Z");

    const dec14 = await report("?from=2026-12-14&to=2026-12-14");
    expect(dec14.json()).toMatchObject({
      from: "2026-12-14",
      to: "2026-12-14",
      total: 1,
      rows: [{ key: "EARLY", count: 1 }],
    });

    const dec15 = await report("?from=2026-12-15&to=2026-12-15");
    expect(dec15.json()).toMatchObject({ total: 1, rows: [{ key: "LATE", count: 1 }] });

    const fromOnly = await report("?from=2026-12-15");
    expect(fromOnly.json()).toMatchObject({ from: "2026-12-15", to: null, total: 1 });

    const toOnly = await report("?to=2026-12-14");
    expect(toOnly.json()).toMatchObject({ from: null, to: "2026-12-14", total: 1 });
  });

  it("keeps the report inside the caller tenant", async () => {
    await insertException("WB-R1", "DAMAGE", "2026-12-10T01:00:00.000Z");
    await insertException("WB-R1", "DAMAGE", "2026-12-10T02:00:00.000Z", otherTenantId);

    expect((await report()).json()).toMatchObject({ total: 1 });

    principal = { ...principal, tenantId: otherTenantId };
    expect((await report()).json()).toMatchObject({ total: 1 });
  });

  it("returns an empty report when there are no exceptions", async () => {
    expect((await report()).json()).toEqual({
      from: null,
      to: null,
      groupBy: "reason",
      total: 0,
      rows: [],
    });
  });

  it("validates query parameters", async () => {
    expect((await report("?from=2026-12-15&to=2026-12-14")).statusCode).toBe(400);
    expect((await report("?from=2026-02-31")).statusCode).toBe(400);
    expect((await report("?from=yesterday")).statusCode).toBe(400);
    expect((await report("?groupBy=warehouse")).statusCode).toBe(400);
  });

  it("requires tracking:read", async () => {
    principal = { ...principal, permissions: [] };
    expect((await report()).statusCode).toBe(403);
  });
});
