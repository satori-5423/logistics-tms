import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ModuleContext, Principal, Waybill } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { TrackingService } from "./tracking-service.ts";
import { registerTrackingRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

describeWithDb("delivery attempts", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-ATTEMPT-1";

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybill: Waybill;
  let published: string[];
  let now: Date;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  afterEach(async () => {
    await app.close();
    for (const tenant of [tenantId, otherTenantId]) {
      await pool.query(`delete from tracking.delivery_attempt where tenant_id = $1`, [tenant]);
      await pool.query(`delete from tracking.event where tenant_id = $1`, [tenant]);
      await pool.query(`delete from tracking.pod_policy where tenant_id = $1`, [tenant]);
    }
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
    waybill = {
      id: randomUUID(),
      tenantId,
      waybillNo,
      orderId: randomUUID(),
      customerId: randomUUID(),
      carrierId: randomUUID(),
      carrierName: "demo carrier",
      status: "OUT_FOR_DELIVERY",
      originCity: "Shanghai",
      destinationCity: "Osaka",
      estimatedDelivery: "2026-12-15",
      createdAt: new Date().toISOString(),
    };

    const transport = {
      getByWaybillNo: async (tenant: string, no: string) =>
        tenant === waybill.tenantId && no === waybillNo ? waybill : null,
      getByWaybillNoAnyTenant: async (no: string) => (no === waybillNo ? waybill : null),
      updateStatus: async (_tenant: string, _no: string, status: Waybill["status"]) => {
        waybill.status = status;
      },
      createWaybill: async () => {
        throw new AppError("INTERNAL", "not used in tracking tests");
      },
    };

    const ctx = {
      db: pool,
      events: {
        publish: async (_db: unknown, event: { name: string }): Promise<void> => {
          published.push(event.name);
        },
      },
      clock: { now: () => now },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl,
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: true,
      },
      ports: {
        transport,
        tracking: new TrackingService(
          pool,
          transport as never,
          {
            publish: async (_db: unknown, event: { name: string }): Promise<void> => {
              published.push(event.name);
            },
          },
          { now: () => now },
        ),
        files: { save: async () => ({}) as never, get: async () => null },
      },
    } as unknown as ModuleContext;

    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = principal;
    });
    app.setErrorHandler((rawError, _request, reply) => {
      if (rawError instanceof AppError) {
        reply.status(rawError.status).send({ error: { code: rawError.code, message: rawError.message } });
        return;
      }
      const error = rawError as Error & { statusCode?: number };
      reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
    });
    registerTrackingRoutes(app, ctx);
    await app.ready();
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
