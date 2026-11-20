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
const NOW = new Date("2026-12-12T12:00:00.000Z");

describeWithDb("cold chain temperatures", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-TEMP-1";

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybill: Waybill;
  let auditEntries: Array<Record<string, unknown>>;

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
      await pool.query(`delete from tracking.temperature_reading where tenant_id = $1`, [tenant]);
      await pool.query(`delete from tracking.temperature_policy where tenant_id = $1`, [tenant]);
    }
  });

  beforeEach(async () => {
    auditEntries = [];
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
      status: "IN_TRANSIT",
      originCity: "Shanghai",
      destinationCity: "Osaka",
      estimatedDelivery: null,
      createdAt: new Date().toISOString(),
    };

    const transport = {
      getByWaybillNo: async (tenant: string, no: string) =>
        tenant === waybill.tenantId && no === waybillNo ? waybill : null,
      getByWaybillNoAnyTenant: async (no: string) => (no === waybillNo ? waybill : null),
      updateStatus: async () => undefined,
      createWaybill: async () => {
        throw new AppError("INTERNAL", "not used in tracking tests");
      },
    };

    const ctx = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => NOW },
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
          { publish: async () => undefined },
          { now: () => NOW },
        ),
        audit: {
          record: async (entry: Record<string, unknown>) => {
            auditEntries.push(entry);
          },
        },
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

  async function putPolicy(minC: number, maxC: number) {
    return app.inject({
      method: "PUT",
      url: "/api/v1/tracking/temperature-policy",
      payload: { minC, maxC },
    });
  }

  async function postReading(payload: Record<string, unknown>, no = waybillNo) {
    return app.inject({
      method: "POST",
      url: `/api/v1/tracking/${no}/temperatures`,
      payload,
    });
  }

  async function alerts(query = "") {
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/temperature-alerts${query}` });
    return response;
  }

  it("returns 404 for a missing policy and no alerts without one", async () => {
    expect((await app.inject({ method: "GET", url: "/api/v1/tracking/temperature-policy" })).statusCode).toBe(404);

    expect((await postReading({ celsius: 50 })).statusCode).toBe(201);
    const response = await alerts();
    expect(response.statusCode).toBe(200);
    expect((response.json() as { items: unknown[] }).items).toEqual([]);
  });

  it("stores and audits the temperature policy", async () => {
    const saved = await putPolicy(2, 8);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ minC: 2, maxC: 8 });

    const fetched = await app.inject({ method: "GET", url: "/api/v1/tracking/temperature-policy" });
    expect(fetched.json()).toEqual({ minC: 2, maxC: 8 });

    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]).toMatchObject({
      action: "tracking.temperature_policy.update",
      entity: "tracking.temperature_policy",
      data: { minC: 2, maxC: 8 },
    });

    expect((await putPolicy(-18, -15)).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/v1/tracking/temperature-policy" })).json()).toEqual({
      minC: -18,
      maxC: -15,
    });
  });

  it("validates the policy range and ordering", async () => {
    expect((await putPolicy(8, 2)).statusCode).toBe(400);
    expect((await putPolicy(2, 2)).statusCode).toBe(400);
    expect((await putPolicy(-101, 0)).statusCode).toBe(400);
    expect((await putPolicy(0, 101)).statusCode).toBe(400);
  });

  it("records readings and audits them", async () => {
    const response = await postReading({
      celsius: 4.5,
      recordedAt: "2026-12-12T10:00:00.000Z",
      location: "Shanghai DC",
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      waybillNo,
      celsius: 4.5,
      recordedAt: "2026-12-12T10:00:00.000Z",
      location: "Shanghai DC",
    });
    expect(auditEntries.at(-1)).toMatchObject({
      action: "tracking.temperature_reading.create",
      data: { waybillNo, celsius: 4.5 },
    });

    const list = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/temperatures` });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: unknown[] }).items).toHaveLength(1);
  });

  it("defaults the recorded time to the current clock", async () => {
    const response = await postReading({ celsius: 3 });
    expect((response.json() as { recordedAt: string }).recordedAt).toBe(NOW.toISOString());
  });

  it("validates readings and unknown waybills", async () => {
    expect((await postReading({ celsius: 101 })).statusCode).toBe(400);
    expect((await postReading({ celsius: -101 })).statusCode).toBe(400);
    expect((await postReading({ celsius: 4, recordedAt: "yesterday" })).statusCode).toBe(400);

    const unknown = await postReading({ celsius: 4 }, "WB-MISSING");
    expect(unknown.statusCode).toBe(404);

    const list = await app.inject({ method: "GET", url: "/api/v1/tracking/WB-MISSING/temperatures" });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: unknown[] }).items).toEqual([]);
  });

  it("alerts only on readings outside the policy", async () => {
    await putPolicy(2, 8);
    await postReading({ celsius: 5, recordedAt: "2026-12-12T09:00:00.000Z" });
    await postReading({ celsius: 9.5, recordedAt: "2026-12-12T10:00:00.000Z", location: "Osaka" });
    await postReading({ celsius: 1, recordedAt: "2026-12-12T11:00:00.000Z" });

    const response = await alerts();
    expect(response.statusCode).toBe(200);
    const items = (response.json() as { items: Array<Record<string, unknown>> }).items;
    expect(items).toHaveLength(2);
    expect(items.find((item) => item["direction"] === "HIGH")).toMatchObject({
      waybillNo,
      celsius: 9.5,
      location: "Osaka",
      minC: 2,
      maxC: 8,
    });
    expect(items.find((item) => item["direction"] === "LOW")).toMatchObject({ celsius: 1, minC: 2, maxC: 8 });
  });

  it("filters alerts by recorded time", async () => {
    await putPolicy(2, 8);
    await postReading({ celsius: 9, recordedAt: "2026-12-12T08:00:00.000Z" });
    await postReading({ celsius: 9, recordedAt: "2026-12-12T10:00:00.000Z" });

    const from = await alerts("?from=2026-12-12T09:00:00.000Z");
    expect((from.json() as { items: unknown[] }).items).toHaveLength(1);

    const to = await alerts("?to=2026-12-12T09:00:00.000Z");
    expect((to.json() as { items: unknown[] }).items).toHaveLength(1);

    expect((await alerts("?from=soon")).statusCode).toBe(400);
  });

  it("keeps policies, readings and alerts inside the tenant", async () => {
    await pool.query(
      `insert into tracking.temperature_policy (tenant_id, min_c, max_c) values ($1, 0, 1)`,
      [otherTenantId],
    );
    await postReading({ celsius: 50 });

    // The tenant has readings but no policy, and must not borrow another one.
    expect((await alerts()).json()).toMatchObject({ items: [] });
    expect((await app.inject({ method: "GET", url: "/api/v1/tracking/temperature-policy" })).statusCode).toBe(404);

    principal = { ...principal, tenantId: otherTenantId };
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/tracking/temperature-policy" })).json(),
    ).toEqual({ minC: 0, maxC: 1 });
    expect((await alerts()).json()).toMatchObject({ items: [] });
    expect((await postReading({ celsius: 4 })).statusCode).toBe(404);
  });

  it("requires tracking permissions", async () => {
    principal = { ...principal, permissions: [] };
    expect((await app.inject({ method: "GET", url: "/api/v1/tracking/temperature-policy" })).statusCode).toBe(403);
    expect((await putPolicy(2, 8)).statusCode).toBe(403);
    expect((await postReading({ celsius: 4 })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/temperatures` })).statusCode).toBe(403);
    expect((await alerts()).statusCode).toBe(403);
  });
});
