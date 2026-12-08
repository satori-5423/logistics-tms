import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModuleContext, Ports, Waybill } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { createPublicTrackingLimiter } from "./public-tracking.ts";
import { registerTrackingRoutes } from "./routes.ts";

const TENANT_ID = "00000000-0000-0000-0000-000000000001";

function sampleWaybill(overrides: Partial<Waybill> = {}): Waybill {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    tenantId: TENANT_ID,
    waybillNo: "WB-0001",
    orderId: "22222222-2222-2222-2222-222222222222",
    customerId: "33333333-3333-3333-3333-333333333333",
    carrierId: "44444444-4444-4444-4444-444444444444",
    carrierName: "demo carrier",
    status: "IN_TRANSIT",
    originCity: "Shanghai",
    destinationCity: "Osaka",
    estimatedDelivery: "2026-12-12",
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

interface Harness {
  app: FastifyInstance;
  limiter: ReturnType<typeof createPublicTrackingLimiter>;
  lookup: ReturnType<typeof vi.fn>;
  listEvents: ReturnType<typeof vi.fn>;
  logs: () => Array<Record<string, unknown>>;
  advance: (ms: number) => void;
}

const openApps: FastifyInstance[] = [];

async function buildApp(
  options: { enabled?: boolean; limit?: number; windowMs?: number; waybill?: Waybill | null } = {},
): Promise<Harness> {
  const lines: string[] = [];
  let now = 0;
  const waybill = options.waybill === undefined ? sampleWaybill() : options.waybill;
  const lookup = vi.fn(async (waybillNo: string) => (waybill && waybill.waybillNo === waybillNo ? waybill : null));
  const listEvents = vi.fn(async () => []);
  const limiter = createPublicTrackingLimiter(
    { limit: options.limit ?? 3, windowMs: options.windowMs ?? 1_000 },
    () => now,
  );

  const ctx = {
    db: {} as never,
    events: { publish: async () => undefined },
    clock: { now: () => new Date(now) },
    config: {
      nodeEnv: "test",
      apiPort: 0,
      databaseUrl: "",
      jwtSecret: "test",
      defaultTenantId: TENANT_ID,
      defaultTenantSlug: "demo",
      corsOrigins: [],
      publicTrackingEnabled: options.enabled ?? true,
    },
    ports: {
      transport: { getByWaybillNoAnyTenant: lookup },
      tracking: { listEvents },
    } as unknown as Ports,
  } as unknown as ModuleContext;

  const app = Fastify({
    logger: {
      level: "info",
      stream: {
        write(chunk: string) {
          lines.push(chunk);
        },
      },
    },
  });
  app.setErrorHandler((rawError, _request, reply) => {
    if (rawError instanceof AppError) {
      reply.status(rawError.status).send({
        error: { code: rawError.code, message: rawError.message, details: rawError.details },
      });
      return;
    }
    reply.status(500).send({ error: { code: "INTERNAL", message: "internal server error" } });
  });
  registerTrackingRoutes(app, ctx, { publicTrackingLimiter: limiter });
  await app.ready();
  openApps.push(app);

  return {
    app,
    limiter,
    lookup,
    listEvents,
    logs: () =>
      lines
        .join("")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    advance: (ms) => {
      now += ms;
    },
  };
}

afterEach(async () => {
  await Promise.all(openApps.splice(0).map((app) => app.close()));
});

describe("GET /api/v1/public/tracking/:waybillNo", () => {
  it("returns the public timeline for a known waybill", async () => {
    const { app } = await buildApp();
    const response = await app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-0001" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      waybillNo: "WB-0001",
      status: "IN_TRANSIT",
      originCity: "Shanghai",
      destinationCity: "Osaka",
      events: [],
    });
  });

  it("returns an identical failure for unknown waybills and disabled public tracking", async () => {
    const enabled = await buildApp();
    const missing = await enabled.app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-404" });

    const disabledHarness = await buildApp({ enabled: false });
    const disabled = await disabledHarness.app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-404" });

    expect(missing.statusCode).toBe(404);
    expect(disabled.statusCode).toBe(missing.statusCode);
    expect(disabled.body).toBe(missing.body);
    expect(missing.json()).toEqual({
      error: { code: "NOT_FOUND", message: "tracking information is not available" },
    });
    expect(disabledHarness.lookup).not.toHaveBeenCalled();
  });

  it("throttles one client IP after the sliding window limit", async () => {
    const { app, lookup, logs } = await buildApp({ limit: 2 });
    expect((await app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-0001" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-0001" })).statusCode).toBe(200);

    const throttled = await app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-0001" });
    expect(throttled.statusCode).toBe(404);
    expect(throttled.json().error.message).toBe("tracking information is not available");
    expect(throttled.headers["retry-after"]).toBeDefined();
    // The limiter short-circuits before the lookup, so throttling leaks nothing.
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(logs().some((line) => line["reason"] === "rate_limited")).toBe(true);
  });

  it("recovers once the window has slid past the oldest request", async () => {
    const { app, advance } = await buildApp({ limit: 1, windowMs: 1_000 });
    expect((await app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-0001" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-0001" })).statusCode).toBe(404);
    advance(1_000);
    expect((await app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-0001" })).statusCode).toBe(200);
  });

  it("tracks each client IP separately", async () => {
    const { app } = await buildApp({ limit: 1 });
    const first = await app.inject({
      method: "GET",
      url: "/api/v1/public/tracking/WB-0001",
      remoteAddress: "203.0.113.10",
    });
    const second = await app.inject({
      method: "GET",
      url: "/api/v1/public/tracking/WB-0001",
      remoteAddress: "203.0.113.11",
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
  });

  it("logs failed lookups as anomalous access", async () => {
    const { app, logs } = await buildApp();
    await app.inject({ method: "GET", url: "/api/v1/public/tracking/WB-UNKNOWN", remoteAddress: "203.0.113.10" });
    const entry = logs().find((line) => line["reason"] === "unknown_waybill");
    expect(entry).toBeDefined();
    expect(entry).toMatchObject({
      msg: "public tracking lookup failed",
      ip: "203.0.113.10",
      waybillNo: "WB-UNKNOWN",
    });
  });
});
