import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { EventBus, Principal, Waybill } from "@logistics/contracts";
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

describeWithDb("delivery attempts", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-ATTEMPT-1";

  let pool: pg.Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybill: Waybill;
  let published: string[];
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
    await deleteTrackingTenantData(pool, [tenantId, otherTenantId]);
  });

  beforeEach(async () => {
    now = new Date("2026-12-11T09:00:00.000Z");
    published = [];
    principal = {
      userId: randomUUID(),
      tenantId,
      username: "warehouse",
      roles: ["warehouse"],
      permissions: ["tracking:read", "tracking:write"],
    };
    waybill = sampleWaybill(tenantId, waybillNo, {
      status: "OUT_FOR_DELIVERY",
      estimatedDelivery: "2026-12-15",
    });
    const waybills = new Map([[waybillKey(tenantId, waybillNo), waybill]]);
    const transport = createFakeTransport(waybills);
    const events: EventBus = {
      publish: async (_db, event) => {
        published.push(event.name);
      },
    };
    const ctx = createTrackingContext({
      pool,
      tenantId,
      transport,
      events,
      clock: { now: () => now },
    });
    app = await createTrackingTestApp({ ctx, getPrincipal: () => principal });
  });

  async function postAttempt(payload: Record<string, unknown>, no = waybillNo) {
    return app.inject({
      method: "POST",
      url: `/api/v1/tracking/${no}/delivery-attempts`,
      payload,
    });
  }

  async function listAttempts(no = waybillNo) {
    return app.inject({ method: "GET", url: `/api/v1/tracking/${no}/delivery-attempts` });
  }

  async function count(table: string): Promise<number> {
    const { rows } = await pool.query<{ count: number }>(
      `select count(*)::int as count from tracking.${table} where tenant_id = $1`,
      [tenantId],
    );
    return rows[0]!.count;
  }

  it("records a failed attempt without touching the timeline", async () => {
    const response = await postAttempt({ outcome: "FAILED", reason: "NOBODY_HOME", note: "left a card" });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      waybillNo,
      outcome: "FAILED",
      reason: "NOBODY_HOME",
      note: "left a card",
    });
    expect(await count("delivery_attempt")).toBe(1);
    expect(await count("event")).toBe(0);
    expect(published).toEqual([]);

    const list = await listAttempts();
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: unknown[] }).items).toHaveLength(1);
  });

  it("appends a DELIVERED event when the attempt succeeds", async () => {
    const response = await postAttempt({
      outcome: "DELIVERED",
      attemptedAt: "2026-12-11T10:30:00.000Z",
      note: "handed to recipient",
    });
    expect(response.statusCode).toBe(201);

    const { rows } = await pool.query<{ status: string; occurred_at: Date }>(
      `select status, occurred_at from tracking.event where tenant_id = $1`,
      [tenantId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("DELIVERED");
    expect(rows[0]!.occurred_at.toISOString()).toBe("2026-12-11T10:30:00.000Z");
    expect(waybill.status).toBe("DELIVERED");
    expect(published).toContain("shipment.delivered");
    expect(published).toContain("tracking.updated");
  });

  it("defaults the attempt time to the current clock", async () => {
    const response = await postAttempt({ outcome: "FAILED", reason: "RESCHEDULED" });
    expect(response.statusCode).toBe(201);
    expect((response.json() as { attemptedAt: string }).attemptedAt).toBe(now.toISOString());
  });

  it("lists attempts newest first", async () => {
    await postAttempt({ outcome: "FAILED", attemptedAt: "2026-12-10T09:00:00.000Z" });
    await postAttempt({ outcome: "FAILED", attemptedAt: "2026-12-11T09:00:00.000Z" });
    const list = await listAttempts();
    const items = (list.json() as { items: Array<{ attemptedAt: string }> }).items;
    expect(items.map((item) => item.attemptedAt)).toEqual([
      "2026-12-11T09:00:00.000Z",
      "2026-12-10T09:00:00.000Z",
    ]);
  });

  it("does not record a delivered attempt when the POD policy rejects delivery", async () => {
    await pool.query(
      `insert into tracking.pod_policy (tenant_id, require_pod_on_delivery) values ($1, true)`,
      [tenantId],
    );
    const response = await postAttempt({ outcome: "DELIVERED" });
    expect(response.statusCode).toBe(422);
    expect(await count("delivery_attempt")).toBe(0);
    expect(await count("event")).toBe(0);
  });

  it("returns 404 for unknown waybills", async () => {
    const response = await postAttempt({ outcome: "FAILED" }, "WB-MISSING");
    expect(response.statusCode).toBe(404);
    expect(await count("delivery_attempt")).toBe(0);

    const list = await listAttempts("WB-MISSING");
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: unknown[] }).items).toEqual([]);
  });

  it("validates outcome and timestamps", async () => {
    const outcome = await postAttempt({ outcome: "LOST" });
    expect(outcome.statusCode).toBe(400);
    expect(outcome.json().error.code).toBe("VALIDATION_FAILED");

    const attemptedAt = await postAttempt({ outcome: "FAILED", attemptedAt: "yesterday" });
    expect(attemptedAt.statusCode).toBe(400);
    expect(await count("delivery_attempt")).toBe(0);
  });

  it("keeps attempts inside the tenant", async () => {
    await postAttempt({ outcome: "FAILED" });
    principal = { ...principal, tenantId: otherTenantId };
    const list = await listAttempts();
    expect((list.json() as { items: unknown[] }).items).toEqual([]);
    expect((await postAttempt({ outcome: "FAILED" })).statusCode).toBe(404);
  });

  it("requires tracking permissions", async () => {
    principal = { ...principal, permissions: ["tracking:write"] };
    expect((await listAttempts()).statusCode).toBe(403);

    principal = { ...principal, permissions: ["tracking:read"] };
    expect((await postAttempt({ outcome: "FAILED" })).statusCode).toBe(403);
  });
});
