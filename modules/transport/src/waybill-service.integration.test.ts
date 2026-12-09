import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  Carrier,
  CarrierRateQuote,
  DomainEventInput,
  MdmPort,
  ModuleContext,
  Principal,
} from "@logistics/contracts";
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
  let quotes: CarrierRateQuote[];
  let quoteLanes: { originCity: string; destinationCity: string }[];

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl });
    for (const file of readdirSync(migrationsDir).sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), "utf8"));
    }
  });

  beforeEach(async () => {
    published = [];
    sequence = 0;
    quotes = [];
    quoteLanes = [];
    const mdm: MdmPort = {
      getCustomer: async () => null,
      getWarehouse: async () => null,
      getItem: async () => null,
      getItemBySku: async () => null,
      getDefaultCarrier: async () => defaultCarrier,
      getCarrier: async (_tenantId, carrierId) => (carrierId === defaultCarrier.id ? defaultCarrier : null),
      getActiveCarrierContract: async () => null,
      quoteCarrierRates: async (_tenantId, query) => {
        quoteLanes.push({ originCity: query.originCity, destinationCity: query.destinationCity });
        return quotes;
      },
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

  function rate(
    carrierId: string,
    carrierName: string,
    transitDays: number,
    amount: number,
    currency = "CNY",
  ): CarrierRateQuote {
    return {
      carrierId,
      carrierName,
      serviceLevel: "STANDARD",
      transitDays,
      amount: { amount, currency },
      validFrom: null,
      validTo: null,
    };
  }

  function inDays(days: number): string {
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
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
    // Tenants without a policy keep the historical path: no rate query at all.
    expect(quoteLanes).toEqual([]);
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

  it("picks the cheapest quote for LOWEST_PRICE and uses its transit time", async () => {
    await service.setPolicy(tenantId, { strategy: "LOWEST_PRICE" });
    const fastId = randomUUID();
    const cheapId = randomUUID();
    quotes = [rate(fastId, "Fast Express", 2, 8000), rate(cheapId, "Cheap Standard", 4, 5500)];

    const orderId = randomUUID();
    const waybill = await service.createWaybill(payload(orderId));
    expect(waybill.carrierId).toBe(cheapId);
    expect(waybill.carrierName).toBe("Cheap Standard");
    expect(waybill.estimatedDelivery).toBe(inDays(4));

    const row = await rowOf(orderId);
    expect(row.selection_strategy).toBe("LOWEST_PRICE");
    expect(row.selection_reason).toContain("5500 CNY");
    expect(quoteLanes).toEqual([{ originCity: "Shanghai", destinationCity: "Beijing" }]);
  });

  it("picks the fastest quote for FASTEST", async () => {
    await service.setPolicy(tenantId, { strategy: "FASTEST" });
    const fastId = randomUUID();
    const cheapId = randomUUID();
    quotes = [rate(cheapId, "Cheap Standard", 4, 5500), rate(fastId, "Fast Express", 2, 8000)];

    const orderId = randomUUID();
    const waybill = await service.createWaybill(payload(orderId));
    expect(waybill.carrierId).toBe(fastId);
    expect(waybill.estimatedDelivery).toBe(inDays(2));

    const row = await rowOf(orderId);
    expect(row.selection_strategy).toBe("FASTEST");
    expect(row.selection_reason).toContain("2 day(s)");
  });

  it("uses the quote of the configured carrier for SPECIFIED", async () => {
    const preferredCarrierId = randomUUID();
    await service.setPolicy(tenantId, {
      strategy: "SPECIFIED",
      preferredCarrierId,
      preferredCarrierName: "Preferred Logistics",
    });
    quotes = [rate(preferredCarrierId, "Preferred Logistics", 5, 12000)];

    const orderId = randomUUID();
    const waybill = await service.createWaybill(payload(orderId));
    expect(waybill.estimatedDelivery).toBe(inDays(5));
    expect((await rowOf(orderId)).selection_strategy).toBe("SPECIFIED");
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
