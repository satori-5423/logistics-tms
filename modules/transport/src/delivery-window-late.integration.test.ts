import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ModuleContext, Permission, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerTransportRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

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

  let pool: pg.Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  beforeEach(async () => {
    permissions = ["transport:read"];
    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = { ...principal, permissions };
    });
    app.setErrorHandler((rawError, _request, reply) => {
      if (rawError instanceof AppError) {
        reply.status(rawError.status).send({
          error: { code: rawError.code, message: rawError.message, details: rawError.details },
        });
        return;
      }
      const status = (rawError as { statusCode?: number }).statusCode ?? 500;
      reply.status(status).send({ error: { code: "INTERNAL", message: (rawError as Error).message } });
    });
    registerTransportRoutes(app, {
      db: pool,
      events: { publish: async () => undefined },
      ports: {
        transport: {},
        tracking: { appendEvent: async () => ({}), listEvents: async () => [] },
        mdm: {},
        files: {},
        audit: { record: async () => undefined },
      },
    } as unknown as ModuleContext);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await pool.query(`delete from transport.delivery_window where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from transport.waybill where tenant_id = $1`, [tenantId]);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(status: string, scopeTenantId = tenantId): Promise<string> {
    const waybillNo = `WB-LATE-${randomUUID().slice(0, 10)}`;
    await pool.query(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery,
          selection_strategy, selection_reason)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'Shanghai', 'Ningbo', null, 'CALLER', 'test')`,
      [randomUUID(), scopeTenantId, waybillNo, randomUUID(), randomUUID(), randomUUID(), "Carrier", status],
    );
    return waybillNo;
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
