import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Carrier, DomainEventInput, MdmPort, ModuleContext, Principal } from "@logistics/contracts";
import { registerTransportRoutes } from "./routes.ts";
import { WaybillService } from "./waybill-service.ts";

const migrationsDir = fileURLToPath(new URL("../db/migrations", import.meta.url));
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const describeWithDb = databaseUrl ? describe : describe.skip;

const defaultCarrier: Carrier = {
  id: randomUUID(),
  code: "DEFAULT",
  name: "Default Logistics",
  serviceLevel: "STANDARD",
  active: true,
};

describeWithDb("transport carrier policy and selection", () => {
  const tenantId = randomUUID();
  const principal: Principal = {
    userId: randomUUID(),
    tenantId,
    username: "transport-test",
    roles: ["admin"],
    permissions: ["transport:read", "transport:write"],
  };

  let pool: pg.Pool;
  let app: FastifyInstance;
  let published: DomainEventInput[];
  let sequence: number;
  let service: WaybillService;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  beforeEach(async () => {
    published = [];
    sequence = 0;
    const mdm: MdmPort = {
      getCustomer: async () => null,
      getWarehouse: async () => null,
      getItem: async () => null,
      getDefaultCarrier: async () => defaultCarrier,
      getCarrier: async () => defaultCarrier,
      quoteCarrierRates: async () => [],
      itemNames: async () => new Map(),
      customerNames: async () => new Map(),
      warehouseNames: async () => new Map(),
    };
    service = new WaybillService(
      pool,
      { next: async () => ++sequence },
      { publish: async (_db, event) => void published.push(event) },
      mdm,
    );

    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = principal;
    });
    app.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { status?: number; details?: unknown };
      const status = error.status ?? 500;
      reply.status(status).send({
        error: { code: status === 400 ? "VALIDATION_FAILED" : "INTERNAL", message: error.message, details: error.details },
      });
    });
    registerTransportRoutes(app, {
      db: pool,
      events: { publish: async () => undefined },
      ports: { transport: service },
    } as unknown as ModuleContext);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await pool.query(`delete from transport.waybill where tenant_id = $1`, [tenantId]);
    await pool.query(`delete from transport.carrier_policy where tenant_id = $1`, [tenantId]);
  });

  afterAll(async () => {
    await pool.end();
  });

  function payload(orderId: string, carrier?: { carrierId: string; carrierName: string }) {
    return {
      tenantId,
      payload: {
        orderId,
        customerId: randomUUID(),
        originCity: "Shanghai",
        destinationCity: "Beijing",
        ...carrier,
      },
    };
  }

  async function rowOf(orderId: string): Promise<{ carrier_id: string; selection_strategy: string; selection_reason: string }> {
    const { rows } = await pool.query(
      `select carrier_id, selection_strategy, selection_reason
         from transport.waybill where tenant_id = $1 and order_id = $2`,
      [tenantId, orderId],
    );
    return rows[0];
  }

  it("records the caller carrier when no policy is configured", async () => {
    const carrierId = randomUUID();
    const orderId = randomUUID();
    const waybill = await service.createWaybill(payload(orderId, { carrierId, carrierName: "Caller Carrier" }));

    expect(waybill.carrierId).toBe(carrierId);
    const row = await rowOf(orderId);
    expect(row.selection_strategy).toBe("CALLER");
    expect(row.selection_reason).toContain("no carrier policy");
    expect(published.map((event) => event.name)).toEqual(["waybill.created"]);
  });

  it("falls back to mdm's default carrier and records the default strategy", async () => {
    const orderId = randomUUID();
    const waybill = await service.createWaybill(payload(orderId));
    expect(waybill.carrierId).toBe(defaultCarrier.id);

    const row = await rowOf(orderId);
    expect(row.selection_strategy).toBe("DEFAULT");
    expect(row.selection_reason).toContain("first active carrier");
  });

  it("applies LOWEST_PRICE and records why no quote was used", async () => {
    await service.setPolicy(tenantId, { strategy: "LOWEST_PRICE" });
    const orderId = randomUUID();
    await service.createWaybill(payload(orderId));

    const row = await rowOf(orderId);
    expect(row.selection_strategy).toBe("LOWEST_PRICE");
    expect(row.selection_reason).toContain("no rate quote");
    expect(row.selection_reason).toContain(defaultCarrier.id);
  });

  it("uses the carrier configured for SPECIFIED", async () => {
    const preferredCarrierId = randomUUID();
    await service.setPolicy(tenantId, {
      strategy: "SPECIFIED",
      preferredCarrierId,
      preferredCarrierName: "Preferred Logistics",
    });

    const orderId = randomUUID();
    const waybill = await service.createWaybill(payload(orderId));
    expect(waybill.carrierId).toBe(preferredCarrierId);
    expect(waybill.carrierName).toBe("Preferred Logistics");

    const row = await rowOf(orderId);
    expect(row.selection_strategy).toBe("SPECIFIED");
    expect(row.selection_reason).toContain("carrier policy");
  });

  it("upserts and reads the policy over HTTP", async () => {
    const empty = await app.inject({ method: "GET", url: "/api/v1/transport/carrier-policy" });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ strategy: null, preferredCarrierId: null, preferredCarrierName: null });

    const first = await app.inject({
      method: "PUT",
      url: "/api/v1/transport/carrier-policy",
      payload: { strategy: "FASTEST" },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ strategy: "FASTEST" });

    const preferredCarrierId = randomUUID();
    const second = await app.inject({
      method: "PUT",
      url: "/api/v1/transport/carrier-policy",
      payload: { strategy: "SPECIFIED", preferredCarrierId, preferredCarrierName: "Preferred Logistics" },
    });
    expect(second.statusCode).toBe(200);

    const stored = await app.inject({ method: "GET", url: "/api/v1/transport/carrier-policy" });
    expect(stored.json()).toEqual({
      strategy: "SPECIFIED",
      preferredCarrierId,
      preferredCarrierName: "Preferred Logistics",
    });
  });

  it("rejects SPECIFIED without a preferred carrier over HTTP", async () => {
    const response = await app.inject({
      method: "PUT",
      url: "/api/v1/transport/carrier-policy",
      payload: { strategy: "SPECIFIED" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("VALIDATION_FAILED");
  });
});
