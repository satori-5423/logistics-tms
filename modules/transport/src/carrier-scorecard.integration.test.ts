import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  Carrier,
  CarrierContract,
  MdmPort,
  ModuleContext,
  Permission,
  Principal,
  TrackingEvent,
  TrackingPort,
} from "@logistics/contracts";
import { registerTransportRoutes } from "./routes.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const carrier: Carrier = {
  id: randomUUID(),
  code: "SC-1",
  name: "Scorecard Carrier",
  serviceLevel: "STANDARD",
  active: true,
};

describeWithDb("carrier scorecard route", () => {
  const tenantId = randomUUID();
  let permissions: Permission[] = ["transport:read"];
  const principal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "scorecard-test",
    roles: ["staff"],
    permissions: [],
  };

  let pool: pg.Pool;
  let app: FastifyInstance;
  let events: Map<string, TrackingEvent[]>;
  let trackingCalls: string[];
  let contract: CarrierContract | null;
  let contractCalls: (string | undefined)[];

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  beforeEach(async () => {
    permissions = ["transport:read"];
    events = new Map();
    trackingCalls = [];
    contract = null;
    contractCalls = [];

    const tracking: TrackingPort = {
      appendEvent: async () => {
        throw new Error("scorecard must not append tracking events");
      },
      listEvents: async (_tenantId, waybillNo) => {
        trackingCalls.push(waybillNo);
        return events.get(waybillNo) ?? [];
      },
    };
    const mdm: MdmPort = {
      getCustomer: async () => null,
      getWarehouse: async () => null,
      getItem: async () => null,
      getItemBySku: async () => null,
      getDefaultCarrier: async () => carrier,
      getCarrier: async (_tenantId, carrierId) => (carrierId === carrier.id ? carrier : null),
      getActiveCarrierContract: async (_tenantId, _carrierId, on) => {
        contractCalls.push(on);
        if (!contract) return null;
        // Mirror mdm: only a contract covering the judgement day is active.
        const day = on ?? new Date().toISOString().slice(0, 10);
        return day >= contract.validFrom && day <= contract.validTo ? contract : null;
      },
      quoteCarrierRates: async () => [],
      itemNames: async () => new Map(),
      customerNames: async () => new Map(),
      warehouseNames: async () => new Map(),
    };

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
      ports: { transport: {}, tracking, mdm },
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

  async function insertWaybill(input: {
    carrierId: string;
    status: string;
    createdAt: string;
  }): Promise<string> {
    const waybillNo = `WB-T-${randomUUID().slice(0, 12)}`;
    await pool.query(
      `insert into transport.waybill
         (id, tenant_id, waybill_no, order_id, customer_id, carrier_id, carrier_name,
          status, origin_city, destination_city, estimated_delivery,
          selection_strategy, selection_reason, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'Shanghai', 'Beijing', null, 'CALLER', 'test', $9)`,
      [
        randomUUID(),
        tenantId,
        waybillNo,
        randomUUID(),
        randomUUID(),
        input.carrierId,
        "Scorecard Carrier",
        input.status,
        input.createdAt,
      ],
    );
    return waybillNo;
  }

  function event(waybillNo: string, status: string, occurredAt: string): TrackingEvent {
    return { id: randomUUID(), waybillNo, status, location: null, note: null, occurredAt };
  }

  it("reports totals and the average transit time from tracking events", async () => {
    const first = await insertWaybill({ carrierId: carrier.id, status: "DELIVERED", createdAt: "2026-01-10T00:00:00Z" });
    const second = await insertWaybill({ carrierId: carrier.id, status: "DELIVERED", createdAt: "2026-01-10T06:00:00Z" });
    await insertWaybill({ carrierId: carrier.id, status: "EXCEPTION", createdAt: "2026-01-10T00:00:00Z" });
    events.set(first, [event(first, "PICKED_UP", "2026-01-10T02:00:00Z"), event(first, "DELIVERED", "2026-01-11T12:00:00Z")]);
    events.set(second, [event(second, "DELIVERED", "2026-01-11T06:00:00Z")]);

    const response = await app.inject({ method: "GET", url: `/api/v1/carriers/${carrier.id}/scorecard` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      carrierId: carrier.id,
      from: null,
      to: null,
      totalWaybills: 3,
      deliveredWaybills: 2,
      exceptionWaybills: 1,
      measuredDeliveries: 2,
      averageTransitHours: 30,
      contractNo: null,
      contractValidTo: null,
      contractActive: false,
    });
    // The contract is resolved once per request, not per waybill.
    expect(contractCalls).toHaveLength(1);
  });

  function makeContract(validFrom: string, validTo: string, contractNo = "CT-2026-001"): CarrierContract {
    return {
      id: randomUUID(),
      carrierId: carrier.id,
      carrierName: carrier.name,
      contractNo,
      validFrom,
      validTo,
      notes: null,
      archivedAt: null,
      createdAt: new Date().toISOString(),
    };
  }

  it("reports the active carrier contract next to the score", async () => {
    contract = makeContract("2020-01-01", "2099-12-31", "CT-2026-042");
    await insertWaybill({ carrierId: carrier.id, status: "DELIVERED", createdAt: "2026-01-10T00:00:00Z" });

    const response = await app.inject({ method: "GET", url: `/api/v1/carriers/${carrier.id}/scorecard` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      totalWaybills: 1,
      contractNo: "CT-2026-042",
      contractValidTo: "2099-12-31",
      contractActive: true,
    });
    expect(contractCalls).toHaveLength(1);
  });

  it("marks an expired contract as inactive", async () => {
    contract = makeContract("2020-01-01", "2021-01-01");

    const response = await app.inject({ method: "GET", url: `/api/v1/carriers/${carrier.id}/scorecard` });
    expect(response.json()).toMatchObject({
      contractNo: null,
      contractValidTo: null,
      contractActive: false,
    });
  });

  it("judges the contract on the range end instead of today", async () => {
    contract = makeContract("2025-01-01", "2025-06-30");

    const historical = await app.inject({
      method: "GET",
      url: `/api/v1/carriers/${carrier.id}/scorecard?to=2025-06-30`,
    });
    expect(historical.json()).toMatchObject({ contractNo: "CT-2026-001", contractActive: true });
    expect(contractCalls.at(-1)).toBe("2025-06-30");

    const today = await app.inject({ method: "GET", url: `/api/v1/carriers/${carrier.id}/scorecard` });
    expect(today.json()).toMatchObject({ contractActive: false });
  });

  it("returns a null average when the carrier has no delivery events", async () => {
    await insertWaybill({ carrierId: carrier.id, status: "DELIVERED", createdAt: "2026-01-10T00:00:00Z" });

    const response = await app.inject({ method: "GET", url: `/api/v1/carriers/${carrier.id}/scorecard` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      totalWaybills: 1,
      deliveredWaybills: 1,
      exceptionWaybills: 0,
      measuredDeliveries: 0,
      averageTransitHours: null,
    });
  });

  it("uses the earliest delivery event when a waybill was marked delivered twice", async () => {
    const waybillNo = await insertWaybill({ carrierId: carrier.id, status: "DELIVERED", createdAt: "2026-01-10T00:00:00Z" });
    events.set(waybillNo, [
      event(waybillNo, "DELIVERED", "2026-01-12T00:00:00Z"),
      event(waybillNo, "DELIVERED", "2026-01-11T00:00:00Z"),
    ]);

    const response = await app.inject({ method: "GET", url: `/api/v1/carriers/${carrier.id}/scorecard` });
    expect(response.json()).toMatchObject({ measuredDeliveries: 1, averageTransitHours: 24 });
  });

  it("filters waybills by UTC calendar day", async () => {
    await insertWaybill({ carrierId: carrier.id, status: "DELIVERED", createdAt: "2026-01-15T23:00:00Z" });
    await insertWaybill({ carrierId: carrier.id, status: "DELIVERED", createdAt: "2026-02-01T00:30:00Z" });

    const january = await app.inject({
      method: "GET",
      url: `/api/v1/carriers/${carrier.id}/scorecard?from=2026-01-01&to=2026-01-31`,
    });
    expect(january.statusCode).toBe(200);
    expect(january.json()).toMatchObject({ from: "2026-01-01", to: "2026-01-31", totalWaybills: 1 });

    const oneDay = await app.inject({
      method: "GET",
      url: `/api/v1/carriers/${carrier.id}/scorecard?from=2026-01-15&to=2026-01-15`,
    });
    expect(oneDay.json()).toMatchObject({ totalWaybills: 1 });

    const all = await app.inject({
      method: "GET",
      url: `/api/v1/carriers/${carrier.id}/scorecard?from=&to=`,
    });
    expect(all.json()).toMatchObject({ from: null, to: null, totalWaybills: 2 });
  });

  it("returns zeros for a carrier without waybills", async () => {
    const response = await app.inject({ method: "GET", url: `/api/v1/carriers/${carrier.id}/scorecard` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      totalWaybills: 0,
      deliveredWaybills: 0,
      exceptionWaybills: 0,
      measuredDeliveries: 0,
      averageTransitHours: null,
    });
  });

  it("returns 404 for an unknown or malformed carrier id", async () => {
    const unknown = await app.inject({ method: "GET", url: `/api/v1/carriers/${randomUUID()}/scorecard` });
    expect(unknown.statusCode).toBe(404);

    const malformed = await app.inject({ method: "GET", url: "/api/v1/carriers/not-a-uuid/scorecard" });
    expect(malformed.statusCode).toBe(404);
  });

  it("rejects a reversed range", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/carriers/${carrier.id}/scorecard?from=2026-02-01&to=2026-01-01`,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("VALIDATION_FAILED");
  });

  it("requires transport:read", async () => {
    permissions = [];
    const response = await app.inject({ method: "GET", url: `/api/v1/carriers/${carrier.id}/scorecard` });
    expect(response.statusCode).toBe(403);
  });
});
