import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { TrackingService } from "./tracking-service.ts";
import { registerTrackingRoutes } from "./routes.ts";

const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));

const NOW = new Date("2026-12-12T12:00:00.000Z");

function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * 3_600_000);
}

describeWithDb("tracking alerts", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();

  let pool: Pool;
  let app: FastifyInstance;
  let principal: Principal;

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
      await pool.query(`delete from tracking.event where tenant_id = $1`, [tenant]);
    }
  });

  beforeEach(async () => {
    principal = {
      userId: randomUUID(),
      tenantId,
      username: "warehouse",
      roles: ["warehouse"],
      permissions: ["tracking:read"],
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
        transport: {} as never,
        tracking: new TrackingService(
          pool,
          {} as never,
          { publish: async () => undefined },
          { now: () => NOW },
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

  async function insertEvent(
    waybillNo: string,
    status: string,
    location: string | null,
    occurredAt: Date,
    tenant = tenantId,
  ): Promise<void> {
    await pool.query(
      `insert into tracking.event (id, tenant_id, waybill_no, status, location, note, occurred_at)
       values ($1, $2, $3, $4, $5, null, $6)`,
      [randomUUID(), tenant, waybillNo, status, location, occurredAt.toISOString()],
    );
  }

  interface AlertItem {
    waybillNo: string;
    kind: string;
    lastStatus: string;
    lastLocation: string | null;
    since: string;
    hours: number;
  }

  async function alerts(query = ""): Promise<{ statusCode: number; items: AlertItem[] }> {
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/alerts${query}` });
    const body = response.json() as { items?: AlertItem[]; error?: { code: string } };
    return { statusCode: response.statusCode, items: body.items ?? [] };
  }

  it("flags waybills whose latest event is older than staleHours", async () => {
    await insertEvent("WB-STALE", "IN_TRANSIT", "Shanghai", hoursAgo(30));
    const result = await alerts("?staleHours=24&dwellHours=72");
    expect(result.statusCode).toBe(200);
    expect(result.items).toEqual([
      {
        waybillNo: "WB-STALE",
        kind: "STALE",
        lastStatus: "IN_TRANSIT",
        lastLocation: "Shanghai",
        since: hoursAgo(30).toISOString(),
        hours: 30,
      },
    ]);
  });

  it("does not flag recent activity", async () => {
    await insertEvent("WB-FRESH", "IN_TRANSIT", "Shanghai", hoursAgo(10));
    expect((await alerts()).items).toEqual([]);
  });

  it("flags a dwell when status and location stay unchanged", async () => {
    await insertEvent("WB-DWELL", "IN_TRANSIT", "Shanghai", hoursAgo(20));
    await insertEvent("WB-DWELL", "IN_TRANSIT", "Shanghai", hoursAgo(2));

    const result = await alerts("?staleHours=24&dwellHours=12");
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      waybillNo: "WB-DWELL",
      kind: "DWELL",
      since: hoursAgo(20).toISOString(),
      hours: 20,
    });
  });

  it("resets the dwell on a status or location change", async () => {
    await insertEvent("WB-STATUS", "EXCEPTION", "Shanghai", hoursAgo(30));
    await insertEvent("WB-STATUS", "IN_TRANSIT", "Shanghai", hoursAgo(2));
    await insertEvent("WB-LOCATION", "IN_TRANSIT", "Shanghai", hoursAgo(30));
    await insertEvent("WB-LOCATION", "IN_TRANSIT", "Osaka", hoursAgo(2));

    expect((await alerts("?staleHours=24&dwellHours=12")).items).toEqual([]);
  });

  it("never alerts on delivered waybills", async () => {
    await insertEvent("WB-DONE", "DELIVERED", "Osaka", hoursAgo(100));
    expect((await alerts("?staleHours=1&dwellHours=1")).items).toEqual([]);
  });

  it("treats exactly staleHours as not yet alerting", async () => {
    await insertEvent("WB-EDGE", "IN_TRANSIT", "Shanghai", hoursAgo(24));
    expect((await alerts("?staleHours=24&dwellHours=48")).items).toEqual([]);
  });

  it("treats exactly dwellHours as not yet alerting", async () => {
    await insertEvent("WB-DWELL-EDGE", "IN_TRANSIT", "Shanghai", hoursAgo(12));
    await insertEvent("WB-DWELL-EDGE", "IN_TRANSIT", "Shanghai", hoursAgo(1));
    expect((await alerts("?staleHours=100&dwellHours=12")).items).toEqual([]);
  });

  it("uses the asOf parameter as the reference time", async () => {
    await insertEvent("WB-ASOF", "IN_TRANSIT", "Shanghai", hoursAgo(30));
    const later = new Date(NOW.getTime() + 30 * 3_600_000).toISOString();
    const result = await alerts(`?staleHours=24&dwellHours=100&asOf=${encodeURIComponent(later)}`);
    expect(result.items[0]).toMatchObject({ kind: "STALE", hours: 60 });

    const before = hoursAgo(40).toISOString();
    expect((await alerts(`?staleHours=24&dwellHours=100&asOf=${encodeURIComponent(before)}`)).items).toEqual([]);
  });

  it("sorts alerts by hours descending", async () => {
    await insertEvent("WB-30", "IN_TRANSIT", "Shanghai", hoursAgo(30));
    await insertEvent("WB-40", "IN_TRANSIT", "Shanghai", hoursAgo(40));

    const result = await alerts("?staleHours=24&dwellHours=100");
    expect(result.items.map((item) => item.waybillNo)).toEqual(["WB-40", "WB-30"]);
  });

  it("applies the documented defaults", async () => {
    await insertEvent("WB-DEFAULT", "IN_TRANSIT", "Shanghai", hoursAgo(30));
    const result = await alerts();
    expect(result.statusCode).toBe(200);
    expect(result.items.map((item) => item.kind).sort()).toEqual(["DWELL", "STALE"]);
  });

  it("validates the hour parameters", async () => {
    expect((await alerts("?staleHours=0")).statusCode).toBe(400);
    expect((await alerts("?staleHours=721")).statusCode).toBe(400);
    expect((await alerts("?dwellHours=0")).statusCode).toBe(400);
    expect((await alerts("?asOf=yesterday")).statusCode).toBe(400);
  });

  it("keeps alerts inside the tenant", async () => {
    await insertEvent("WB-OTHER", "IN_TRANSIT", "Shanghai", hoursAgo(30), otherTenantId);
    expect((await alerts("?staleHours=24&dwellHours=100")).items).toEqual([]);

    principal = { ...principal, tenantId: otherTenantId };
    expect((await alerts("?staleHours=24&dwellHours=100")).items).toHaveLength(1);
  });

  it("requires tracking:read", async () => {
    principal = { ...principal, permissions: ["tracking:write"] };
    expect((await alerts()).statusCode).toBe(403);
  });
});
