import Fastify, { type FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";
import type { ModuleContext, Principal } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { registerPodRoutes } from "./pod-routes.ts";

const tenantId = "00000000-0000-4000-8000-000000000001";
const ownerCustomer = "11111111-1111-4111-8111-111111111111";
const otherCustomer = "22222222-2222-4222-8222-222222222222";
const waybillNo = "WB-2026-000001";
const fileId = "33333333-3333-4333-8333-333333333333";

const waybill = {
  id: "44444444-4444-4444-8444-444444444444",
  tenantId,
  waybillNo,
  orderId: "55555555-5555-4555-8555-555555555555",
  customerId: ownerCustomer,
  carrierId: "66666666-6666-4666-8666-666666666666",
  carrierName: "SF",
  status: "DELIVERED" as const,
  originCity: "Shanghai",
  destinationCity: "Beijing",
  estimatedDelivery: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const pod = {
  id: "77777777-7777-4777-8777-777777777777",
  waybillNo,
  fileId,
  kind: "PHOTO" as const,
  note: null,
  receivedBy: null,
  capturedAt: null,
  uploadedBy: null,
  createdAt: "2026-01-02T00:00:00.000Z",
};

function principalWith(customerId?: string): Principal {
  if (customerId) {
    return { userId: "u", tenantId, username: "customer", roles: ["customer"], permissions: [], customerId };
  }
  return {
    userId: "u",
    tenantId,
    username: "staff",
    roles: ["staff"],
    permissions: ["tracking:read"],
  };
}

describe("POD object level access", () => {
  let app: FastifyInstance;

  async function build(as: Principal | null, podFound = true, waybillFound = true): Promise<void> {
    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = as;
    });
    app.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { statusCode?: number };
      if (error instanceof AppError) {
        reply.status(error.status).send({ error: { code: error.code, message: error.message } });
        return;
      }
      reply.status(error.statusCode ?? 500).send({ error: { code: "INTERNAL", message: error.message } });
    });
    const ctx = {
      db: {} as never,
      events: { publish: async () => undefined },
      clock: { now: () => new Date() },
      config: {
        nodeEnv: "test",
        apiPort: 0,
        databaseUrl: "",
        jwtSecret: "test",
        defaultTenantId: tenantId,
        defaultTenantSlug: "test",
        corsOrigins: [],
        publicTrackingEnabled: true,
      },
      ports: {
        transport: { getByWaybillNo: async () => (waybillFound ? waybill : null) },
        orders: {
          getOrderCustomer: async () => ownerCustomer,
          getShipmentMetrics: async () => null,
        },
        files: {
          get: async () => ({
            meta: {
              id: fileId,
              filename: "pod.jpg",
              contentType: "image/jpeg",
              sizeBytes: 9,
              createdAt: "2026-01-02T00:00:00.000Z",
            },
            data: new TextEncoder().encode("pod-bytes"),
          }),
        },
        tracking: { getPod: async () => (podFound ? pod : null) },
      },
    } as unknown as ModuleContext;
    registerPodRoutes(app, ctx);
    await app.ready();
  }

  beforeEach(() => {
    app = undefined as unknown as FastifyInstance;
  });

  it("lets the owning customer download the POD", async () => {
    await build(principalWith(ownerCustomer));
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods/${fileId}` });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("image/jpeg");
    expect(response.body).toBe("pod-bytes");
    await app.close();
  });

  it("hides another customer's waybill behind 404", async () => {
    await build(principalWith(otherCustomer));
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods/${fileId}` });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("NOT_FOUND");
    await app.close();
  });

  it("returns the same response for another customer's waybill and a missing waybill", async () => {
    await build(principalWith(otherCustomer));
    const foreign = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods/${fileId}` });
    await app.close();

    await build(principalWith(otherCustomer), true, false);
    const missing = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods/${fileId}` });
    await app.close();

    expect(foreign.statusCode).toBe(missing.statusCode);
    expect(foreign.body).toBe(missing.body);
  });

  it("lets staff with tracking:read download the POD", async () => {
    await build(principalWith());
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods/${fileId}` });
    expect(response.statusCode).toBe(200);
    await app.close();
  });

  it("requires authentication", async () => {
    await build(null);
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods/${fileId}` });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("hides pods that do not belong to the waybill", async () => {
    await build(principalWith(ownerCustomer), false);
    const response = await app.inject({ method: "GET", url: `/api/v1/tracking/${waybillNo}/pods/${fileId}` });
    expect(response.statusCode).toBe(404);
    await app.close();
  });
});
