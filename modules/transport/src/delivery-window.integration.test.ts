import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ModuleContext, Permission, Principal, TransportPort } from "@logistics/contracts";
import { registerTransportRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("waybill delivery windows", () => {
  const tenantId = randomUUID();
  let permissions: Permission[] = ["transport:read", "transport:write"];
  const principal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "delivery-window-test",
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
    permissions = ["transport:read", "transport:write"];

    // The route only needs the tenant aware lookup; the real service would add
    // selection logic that is irrelevant for nested delivery windows.
    const transportPort = {
      getByWaybillNo: async (scopeTenantId: string, waybillNo: string) => {
        const { rows } = await pool.query(
          `select id, waybill_no from transport.waybill where tenant_id = $1 and waybill_no = $2`,
          [scopeTenantId, waybillNo],
        );
        return rows[0] ? { waybillNo } : null;
      },
    } as unknown as TransportPort;

    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = { ...principal, permissions };
    });
    app.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { status?: number; details?: unknown };
      const status = error.status ?? 500;
      reply.status(status).send({
        error: { code: status < 500 ? "VALIDATION_FAILED" : "INTERNAL", message: error.message, details: error.details },
      });
    });
    registerTransportRoutes(app, {
      db: pool,
      events: { publish: async () => undefined },
      ports: {
        transport: transportPort,
        tracking: { appendEvent: async () => ({}), listEvents: async () => [] },
        mdm: {},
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

  async function insertWaybill(scopeTenantId = tenantId, waybillNo = `WB-DW-${randomUUID().slice(0, 12)}`): Promise<string> {
    await pool.query(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery,
          selection_strategy, selection_reason)
       values ($1, $2, $3, $4, $5, $6, $7, 'CREATED', 'Shanghai', 'Beijing', null, 'CALLER', 'test')`,
      [randomUUID(), scopeTenantId, waybillNo, randomUUID(), randomUUID(), randomUUID(), "Carrier"],
    );
    return waybillNo;
  }

  function windowBody(startHour: number, endHour: number, note?: string) {
    return {
      startsAt: `2026-12-10T${String(startHour).padStart(2, "0")}:00:00+08:00`,
      endsAt: `2026-12-10T${String(endHour).padStart(2, "0")}:00:00+08:00`,
      ...(note ? { note } : {}),
    };
  }

  it("creates and lists windows ordered by start time", async () => {
    const waybillNo = await insertWaybill();

    const afternoon = await app.inject({
      method: "POST",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows`,
      payload: windowBody(14, 18, "evening"),
    });
    expect(afternoon.statusCode).toBe(201);
    expect(afternoon.json()).toMatchObject({
      waybillNo,
      startsAt: "2026-12-10T06:00:00.000Z",
      endsAt: "2026-12-10T10:00:00.000Z",
      note: "evening",
    });

    const morning = await app.inject({
      method: "POST",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows`,
      payload: windowBody(8, 12),
    });
    expect(morning.statusCode).toBe(201);
    expect(morning.json().note).toBeNull();

    const listed = await app.inject({
      method: "GET",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows`,
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().items.map((item: { note: string | null }) => item.note)).toEqual([null, "evening"]);
  });

  it("rejects an inverted or empty window", async () => {
    const waybillNo = await insertWaybill();
    for (const payload of [windowBody(12, 8), windowBody(10, 10)]) {
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/waybills/${waybillNo}/delivery-windows`,
        payload,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("VALIDATION_FAILED");
    }
  });

  it("rejects a timestamp without an offset", async () => {
    const waybillNo = await insertWaybill();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows`,
      payload: { startsAt: "2026-12-10T08:00:00", endsAt: "2026-12-10T12:00:00" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("returns 404 for an unknown waybill on read and write", async () => {
    const listed = await app.inject({ method: "GET", url: `/api/v1/waybills/WB-UNKNOWN/delivery-windows` });
    expect(listed.statusCode).toBe(404);

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/waybills/WB-UNKNOWN/delivery-windows`,
      payload: windowBody(8, 12),
    });
    expect(created.statusCode).toBe(404);
  });

  it("deletes a window once", async () => {
    const waybillNo = await insertWaybill();
    const created = await app.inject({
      method: "POST",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows`,
      payload: windowBody(8, 12),
    });
    const id = created.json().id as string;

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows/${id}`,
    });
    expect(removed.statusCode).toBe(204);

    const again = await app.inject({
      method: "DELETE",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows/${id}`,
    });
    expect(again.statusCode).toBe(404);
  });

  it("hides and protects windows of another tenant", async () => {
    const otherTenantId = randomUUID();
    const otherWaybillNo = await insertWaybill(otherTenantId, `WB-OTHER-${randomUUID().slice(0, 8)}`);
    const windowId = randomUUID();
    await pool.query(
      `insert into transport.delivery_window (id, tenant_id, waybill_no, starts_at, ends_at)
       values ($1, $2, $3, '2026-12-10T08:00:00Z', '2026-12-10T12:00:00Z')`,
      [windowId, otherTenantId, otherWaybillNo],
    );

    const listed = await app.inject({
      method: "GET",
      url: `/api/v1/waybills/${otherWaybillNo}/delivery-windows`,
    });
    expect(listed.statusCode).toBe(404);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/waybills/${otherWaybillNo}/delivery-windows/${windowId}`,
    });
    expect(removed.statusCode).toBe(404);

    const { rows } = await pool.query(
      `select count(*)::int as total from transport.delivery_window where tenant_id = $1`,
      [otherTenantId],
    );
    expect(rows[0].total).toBe(1);
  });

  it("requires transport:write for mutations and transport:read for listing", async () => {
    const waybillNo = await insertWaybill();

    permissions = [];
    const created = await app.inject({
      method: "POST",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows`,
      payload: windowBody(8, 12),
    });
    expect(created.statusCode).toBe(403);

    permissions = ["transport:write"];
    const listed = await app.inject({
      method: "GET",
      url: `/api/v1/waybills/${waybillNo}/delivery-windows`,
    });
    expect(listed.statusCode).toBe(403);
  });
});
