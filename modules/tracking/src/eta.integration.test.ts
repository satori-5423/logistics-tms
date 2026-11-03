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

describeWithDb("waybill ETA", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-ETA-1";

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
      permissions: ["tracking:read"],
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
      estimatedDelivery: "2026-12-15",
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
