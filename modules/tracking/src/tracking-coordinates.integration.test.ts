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

describeWithDb("tracking event coordinates", () => {
  const tenantId = randomUUID();
  const waybillNo = "WB-GEO-1";

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybill: Waybill;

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
    await pool.query(`delete from tracking.event where tenant_id = $1`, [tenantId]);
  });

  beforeEach(async () => {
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
        tenant === tenantId && no === waybillNo ? waybill : null,
      getByWaybillNoAnyTenant: async (no: string) => (no === waybillNo ? waybill : null),
      updateStatus: async () => undefined,
      createWaybill: async () => {
        throw new AppError("INTERNAL", "not used in tracking tests");
      },
    };

    const ctx = {
      db: pool,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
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
        tracking: new TrackingService(pool, transport as never, { publish: async () => undefined }),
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
