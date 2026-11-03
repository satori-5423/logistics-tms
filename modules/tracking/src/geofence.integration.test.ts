import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ModuleContext, Principal, Waybill } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { distanceMeters } from "./geo.ts";
import { TrackingService } from "./tracking-service.ts";
import { registerTrackingRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

const CENTER = { latitude: 31.2304, longitude: 121.4737 };

describeWithDb("geofence detection", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-GEO-1";
  const otherWaybillNo = "WB-GEO-2";

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybills: Map<string, Waybill>;

  const key = (tenant: string, no: string): string => `${tenant}:${no}`;

  function seedWaybill(tenant: string, no: string): Waybill {
    const waybill: Waybill = {
      id: randomUUID(),
      tenantId: tenant,
      waybillNo: no,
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
    waybills.set(key(tenant, no), waybill);
    return waybill;
  }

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
      await pool.query(`delete from tracking.geofence where tenant_id = $1`, [tenant]);
      await pool.query(`delete from tracking.geofence_event where tenant_id = $1`, [tenant]);
    }
  });

  beforeEach(async () => {
    principal = {
      userId: randomUUID(),
      tenantId,
      username: "warehouse",
      roles: ["warehouse"],
      permissions: ["tracking:read", "tracking:write"],
    };
    waybills = new Map();
    seedWaybill(tenantId, waybillNo);
    seedWaybill(otherTenantId, otherWaybillNo);

    const transport = {
      getByWaybillNo: async (tenant: string, no: string) => waybills.get(key(tenant, no)) ?? null,
      getByWaybillNoAnyTenant: async (no: string) =>
        [...waybills.values()].find((candidate) => candidate.waybillNo === no) ?? null,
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

  async function createFence(overrides: Partial<{ name: string; latitude: number; longitude: number; radiusM: number }> = {}) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/tracking/geofences",
      payload: {
        name: overrides.name ?? "Shanghai DC",
        latitude: overrides.latitude ?? CENTER.latitude,
        longitude: overrides.longitude ?? CENTER.longitude,
        radiusM: overrides.radiusM ?? 1_000,
      },
    });
    return response;
  }

  async function check(latitude: number, longitude: number, occurredAt?: string, no = waybillNo) {
    return app.inject({
      method: "POST",
      url: "/api/v1/tracking/geofences/check",
      payload: { waybillNo: no, latitude, longitude, ...(occurredAt ? { occurredAt } : {}) },
    });
  }

  type CheckBody = {
    waybillNo: string;
    occurredAt: string;
    fences: Array<{ geofenceId: string; name: string; inside: boolean; direction: string | null }>;
  };

  async function events(tenant = tenantId, no = waybillNo) {
    const { rows } = await pool.query<{ direction: string; occurred_at: Date }>(
      `select direction, occurred_at from tracking.geofence_event
        where tenant_id = $1 and waybill_no = $2
        order by occurred_at asc, created_at asc`,
      [tenant, no],
    );
    return rows;
  }

  it("creates, lists and deletes fences", async () => {
    const created = await createFence();
    expect(created.statusCode).toBe(201);
    const fence = created.json() as { id: string; name: string; radiusM: number };
    expect(fence).toMatchObject({ name: "Shanghai DC", radiusM: 1000 });

    const list = await app.inject({ method: "GET", url: "/api/v1/tracking/geofences" });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: Array<{ id: string }> }).items.map((item) => item.id)).toEqual([fence.id]);

    const deleted = await app.inject({ method: "DELETE", url: `/api/v1/tracking/geofences/${fence.id}` });
    expect(deleted.statusCode).toBe(204);
    const empty = await app.inject({ method: "GET", url: "/api/v1/tracking/geofences" });
    expect((empty.json() as { items: unknown[] }).items).toEqual([]);

    const again = await app.inject({ method: "DELETE", url: `/api/v1/tracking/geofences/${fence.id}` });
    expect(again.statusCode).toBe(404);
  });

  it("validates coordinates, radius and name", async () => {
    expect((await createFence({ latitude: 91 })).statusCode).toBe(400);
    expect((await createFence({ longitude: -181 })).statusCode).toBe(400);
    expect((await createFence({ radiusM: 0 })).statusCode).toBe(400);
    expect((await createFence({ name: "" })).statusCode).toBe(400);

    const checkBody = await check(91, 0);
    expect(checkBody.statusCode).toBe(400);
  });

  it("records IN then OUT only when the state changes", async () => {
    const created = await createFence({ radiusM: 1_000 });
    const fenceId = (created.json() as { id: string }).id;

    const outside = await check(CENTER.latitude + 0.02, CENTER.longitude);
    expect(outside.statusCode).toBe(200);
    expect((outside.json() as CheckBody).fences[0]).toMatchObject({ geofenceId: fenceId, inside: false, direction: null });

    const entering = await check(CENTER.latitude, CENTER.longitude);
    expect((entering.json() as CheckBody).fences[0]).toMatchObject({ inside: true, direction: "IN" });

    const stillInside = await check(CENTER.latitude + 0.001, CENTER.longitude);
    expect((stillInside.json() as CheckBody).fences[0]).toMatchObject({ inside: true, direction: null });

    const leaving = await check(CENTER.latitude + 0.02, CENTER.longitude);
    expect((leaving.json() as CheckBody).fences[0]).toMatchObject({ inside: false, direction: "OUT" });

    const stillOutside = await check(CENTER.latitude + 0.02, CENTER.longitude);
    expect((stillOutside.json() as CheckBody).fences[0]).toMatchObject({ inside: false, direction: null });

    const recorded = await events();
    expect(recorded.map((row) => row.direction)).toEqual(["IN", "OUT"]);
  });

  it("opens with IN on the first detection inside a fence", async () => {
    await createFence();
    const response = await check(CENTER.latitude, CENTER.longitude);
    expect((response.json() as CheckBody).fences[0]).toMatchObject({ inside: true, direction: "IN" });
    expect((await events()).map((row) => row.direction)).toEqual(["IN"]);
  });

  it("treats the radius as inclusive", async () => {
    const point = { latitude: CENTER.latitude + 0.005, longitude: CENTER.longitude };
    const distance = distanceMeters(CENTER, point);
    const insideFence = (await createFence({ name: "inclusive", radiusM: distance + 1 })).json() as { id: string };
    const outsideFence = (await createFence({ name: "exclusive", radiusM: distance - 1 })).json() as { id: string };

    const response = await check(point.latitude, point.longitude);
    const fences = (response.json() as CheckBody).fences;
    expect(fences.find((fence) => fence.geofenceId === insideFence.id)).toMatchObject({ inside: true, direction: "IN" });
    expect(fences.find((fence) => fence.geofenceId === outsideFence.id)).toMatchObject({
      inside: false,
      direction: null,
    });
  });

  it("uses the supplied occurrence time", async () => {
    await createFence();
    const occurredAt = "2026-02-03T04:05:06.000Z";
    const response = await check(CENTER.latitude, CENTER.longitude, occurredAt);
    expect(response.statusCode).toBe(200);
    expect((response.json() as CheckBody).occurredAt).toBe(occurredAt);
    const recorded = await events();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.occurred_at.toISOString()).toBe(occurredAt);
  });

  it("returns 404 for unknown waybills", async () => {
    await createFence();
    const response = await check(CENTER.latitude, CENTER.longitude, undefined, "WB-MISSING");
    expect(response.statusCode).toBe(404);
  });

  it("keeps fences and detections inside the tenant", async () => {
    const fence = (await createFence()).json() as { id: string };

    principal = { ...principal, tenantId: otherTenantId };
    const list = await app.inject({ method: "GET", url: "/api/v1/tracking/geofences" });
    expect((list.json() as { items: unknown[] }).items).toEqual([]);

    const foreignCheck = await check(CENTER.latitude, CENTER.longitude, undefined, otherWaybillNo);
    expect((foreignCheck.json() as CheckBody).fences).toEqual([]);
    expect(await events(otherTenantId, otherWaybillNo)).toHaveLength(0);

    const deleted = await app.inject({ method: "DELETE", url: `/api/v1/tracking/geofences/${fence.id}` });
    expect(deleted.statusCode).toBe(404);

    principal = { ...principal, tenantId };
    const stillThere = await app.inject({ method: "GET", url: "/api/v1/tracking/geofences" });
    expect((stillThere.json() as { items: unknown[] }).items).toHaveLength(1);
  });

  it("removes detections together with their fence", async () => {
    const fence = (await createFence()).json() as { id: string };
    await check(CENTER.latitude, CENTER.longitude);
    expect(await events()).toHaveLength(1);

    await app.inject({ method: "DELETE", url: `/api/v1/tracking/geofences/${fence.id}` });
    expect(await events()).toHaveLength(0);
  });
});
