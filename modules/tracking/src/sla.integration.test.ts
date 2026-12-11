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

describeWithDb("waybill SLA report", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const waybillNo = "WB-SLA-1";

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;
  let waybill: Waybill;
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
    await pool.query(`delete from tracking.event where tenant_id = $1`, [tenantId]);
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
          { publish: async () => undefined },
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
