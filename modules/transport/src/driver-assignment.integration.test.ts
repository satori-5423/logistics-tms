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
import { WaybillService } from "./waybill-service.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

describeWithDb("driver assignment", () => {
  const tenantId = randomUUID();
  const driverUserId = randomUUID();
  let permissions: Permission[] = ["transport:read", "transport:write"];
  let userId = randomUUID();
  const principal: Principal = {
    userId: "",
    tenantId,
    username: "driver-test",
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
    userId = driverUserId;
    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = { ...principal, userId, permissions };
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
    const waybills = new WaybillService(
      pool,
      { next: async () => 1 },
      { publish: async () => undefined },
      {} as never,
    );
    registerTransportRoutes(app, {
      db: pool,
      events: { publish: async () => undefined },
      ports: {
        transport: waybills,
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
    await pool.query(`delete from transport.waybill where tenant_id = $1`, [tenantId]);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function insertWaybill(
    options: { status?: string; createdAt?: string; assignedTo?: string | null; scopeTenantId?: string } = {},
  ): Promise<{ id: string; waybillNo: string }> {
    const id = randomUUID();
    const waybillNo = `WB-DRV-${randomUUID().slice(0, 10)}`;
    await pool.query(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery, driver_user_id,
          selection_strategy, selection_reason, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'Shanghai', 'Ningbo', null, $9, 'CALLER', 'test', $10)`,
      [
        id,
        options.scopeTenantId ?? tenantId,
        waybillNo,
        randomUUID(),
        randomUUID(),
        randomUUID(),
        "Carrier",
        options.status ?? "CREATED",
        options.assignedTo ?? null,
        options.createdAt ?? new Date().toISOString(),
      ],
    );
    return { id, waybillNo };
  }

  it("assigns and clears the driver and returns the unchanged waybill", async () => {
    const waybill = await insertWaybill();

    const assigned = await app.inject({
      method: "PATCH",
      url: `/api/v1/waybills/${waybill.id}/driver`,
      payload: { driverUserId },
    });
    expect(assigned.statusCode).toBe(200);
    const body = assigned.json();
    expect(Object.keys(body).sort()).toEqual(
      [
        "id",
        "tenantId",
        "waybillNo",
        "orderId",
        "customerId",
        "carrierId",
        "carrierName",
        "status",
        "originCity",
        "destinationCity",
        "estimatedDelivery",
        "createdAt",
      ].sort(),
    );
    expect(body).not.toHaveProperty("driverUserId");

    const stored = await pool.query(`select driver_user_id from transport.waybill where id = $1`, [waybill.id]);
    expect(stored.rows[0].driver_user_id).toBe(driverUserId);

    const cleared = await app.inject({
      method: "PATCH",
      url: `/api/v1/waybills/${waybill.id}/driver`,
      payload: { driverUserId: null },
    });
    expect(cleared.statusCode).toBe(200);
    const afterClear = await pool.query(`select driver_user_id from transport.waybill where id = $1`, [waybill.id]);
    expect(afterClear.rows[0].driver_user_id).toBeNull();
  });

  it("returns 404 for unknown, malformed or other tenant waybills", async () => {
    const unknown = await app.inject({
      method: "PATCH",
      url: `/api/v1/waybills/${randomUUID()}/driver`,
      payload: { driverUserId },
    });
    expect(unknown.statusCode).toBe(404);

    const malformed = await app.inject({
      method: "PATCH",
      url: "/api/v1/waybills/not-a-uuid/driver",
      payload: { driverUserId },
    });
    expect(malformed.statusCode).toBe(404);

    const otherTenantId = randomUUID();
    const other = await insertWaybill({ scopeTenantId: otherTenantId });
    const crossTenant = await app.inject({
      method: "PATCH",
      url: `/api/v1/waybills/${other.id}/driver`,
      payload: { driverUserId },
    });
    expect(crossTenant.statusCode).toBe(404);
    const unchanged = await pool.query(`select driver_user_id from transport.waybill where id = $1`, [other.id]);
    expect(unchanged.rows[0].driver_user_id).toBeNull();

    await pool.query(`delete from transport.waybill where tenant_id = $1`, [otherTenantId]);
  });

  it("rejects a malformed body", async () => {
    const waybill = await insertWaybill();
    for (const payload of [{}, { driverUserId: "nope" }, { driverUserId: 42 }]) {
      const response = await app.inject({
        method: "PATCH",
        url: `/api/v1/waybills/${waybill.id}/driver`,
        payload,
      });
      expect(response.statusCode).toBe(400);
    }
  });

  it("lists only the waybills assigned to the signed in driver", async () => {
    const mineOlder = await insertWaybill({ assignedTo: driverUserId, createdAt: "2026-12-13T01:00:00Z" });
    const mineNewer = await insertWaybill({ assignedTo: driverUserId, createdAt: "2026-12-13T03:00:00Z" });
    await insertWaybill({ assignedTo: randomUUID(), createdAt: "2026-12-13T04:00:00Z" });
    await insertWaybill({ assignedTo: null, createdAt: "2026-12-13T05:00:00Z" });
    const otherTenantId = randomUUID();
    await insertWaybill({ assignedTo: driverUserId, scopeTenantId: otherTenantId });

    permissions = ["driver:read"];
    const response = await app.inject({ method: "GET", url: "/api/v1/driver/waybills" });
    expect(response.statusCode).toBe(200);
    const items = response.json().items as Array<Record<string, unknown>>;
    expect(items.map((item) => item.waybillNo)).toEqual([mineNewer.waybillNo, mineOlder.waybillNo]);
    expect(Object.keys(items[0]!).sort()).toEqual(
      [
        "id",
        "waybillNo",
        "orderId",
        "customerId",
        "status",
        "originCity",
        "destinationCity",
        "estimatedDelivery",
        "createdAt",
      ].sort(),
    );

    await pool.query(`delete from transport.waybill where tenant_id = $1`, [otherTenantId]);
  });

  it("reads the assigned driver for one waybill", async () => {
    const assigned = await insertWaybill({ assignedTo: driverUserId });
    const unassigned = await insertWaybill({ assignedTo: null });

    const withDriver = await app.inject({ method: "GET", url: `/api/v1/waybills/${assigned.waybillNo}/driver` });
    expect(withDriver.statusCode).toBe(200);
    expect(withDriver.json()).toEqual({ driverUserId });

    const withoutDriver = await app.inject({ method: "GET", url: `/api/v1/waybills/${unassigned.waybillNo}/driver` });
    expect(withoutDriver.statusCode).toBe(200);
    expect(withoutDriver.json()).toEqual({ driverUserId: null });
  });

  it("returns 404 for an unknown or other tenant waybill driver", async () => {
    const unknown = await app.inject({ method: "GET", url: "/api/v1/waybills/WB-MISSING/driver" });
    expect(unknown.statusCode).toBe(404);

    const otherTenantId = randomUUID();
    const other = await insertWaybill({ scopeTenantId: otherTenantId, assignedTo: driverUserId });
    const crossTenant = await app.inject({ method: "GET", url: `/api/v1/waybills/${other.waybillNo}/driver` });
    expect(crossTenant.statusCode).toBe(404);

    await pool.query(`delete from transport.waybill where tenant_id = $1`, [otherTenantId]);
  });

  it("requires transport:read to read the assigned driver", async () => {
    const waybill = await insertWaybill({ assignedTo: driverUserId });
    permissions = ["driver:read"];
    const response = await app.inject({ method: "GET", url: `/api/v1/waybills/${waybill.waybillNo}/driver` });
    expect(response.statusCode).toBe(403);
  });

  it("returns an empty list when nothing is assigned", async () => {
    permissions = ["driver:read"];
    const response = await app.inject({ method: "GET", url: "/api/v1/driver/waybills" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [] });
  });

  it("keeps drivers out of the generic waybill surface", async () => {
    const waybill = await insertWaybill({ assignedTo: driverUserId });

    permissions = ["driver:read"];
    expect((await app.inject({ method: "GET", url: `/api/v1/waybills/${waybill.waybillNo}` })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/v1/waybills" })).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/v1/waybills/${waybill.id}/driver`,
          payload: { driverUserId },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("requires driver:read for the driver list", async () => {
    permissions = ["transport:read", "transport:write"];
    expect((await app.inject({ method: "GET", url: "/api/v1/driver/waybills" })).statusCode).toBe(403);
  });
});
