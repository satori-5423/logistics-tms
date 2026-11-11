import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ModuleContext, Permission, Principal } from "@logistics/contracts";
import { registerTransportRoutes } from "./routes.ts";

describe("POST /api/v1/transport/load-plans/evaluate", () => {
  let app: FastifyInstance;
  let permissions: Permission[];
  const principal: Principal = {
    userId: "00000000-0000-4000-8000-000000000001",
    tenantId: "00000000-0000-4000-8000-000000000002",
    username: "load-plan-test",
    roles: ["staff"],
    permissions: [],
  };

  beforeEach(async () => {
    permissions = ["transport:read"];
    app = Fastify();
    app.decorateRequest("principal", null);
    app.addHook("onRequest", async (request) => {
      request.principal = { ...principal, permissions };
    });
    app.setErrorHandler((rawError, _request, reply) => {
      const error = rawError as Error & { status?: number; code?: string };
      const status = error.status ?? 500;
      reply.status(status).send({ error: { code: error.code ?? "INTERNAL", message: error.message } });
    });
    registerTransportRoutes(app, { db: {}, events: {}, ports: {} } as unknown as ModuleContext);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const body = {
    capacity: { maxWeightKg: 200, maxVolumeM3: 2, maxPieces: 20 },
    items: [
      { id: "a", weightKg: 100, volumeM3: 1, pieces: 10 },
      { id: "b", weightKg: 50, volumeM3: 0.5, pieces: 5 },
    ],
  };

  it("returns totals, utilization, feasibility and exceeded dimensions", async () => {
    const feasibleResponse = await app.inject({
      method: "POST",
      url: "/api/v1/transport/load-plans/evaluate",
      payload: body,
    });
    expect(feasibleResponse.statusCode).toBe(200);
    expect(feasibleResponse.json()).toEqual({
      totals: { weightKg: 150, volumeM3: 1.5, pieces: 15 },
      utilization: { weightKg: 0.75, volumeM3: 0.75, pieces: 0.75 },
      feasible: true,
      exceeded: [],
    });

    const overloaded = await app.inject({
      method: "POST",
      url: "/api/v1/transport/load-plans/evaluate",
      payload: { ...body, capacity: { maxPieces: 10 } },
    });
    expect(overloaded.json()).toMatchObject({ feasible: false, exceeded: ["pieces"] });
  });

  it("rejects an empty capacity and duplicate item ids", async () => {
    const emptyCapacity = await app.inject({
      method: "POST",
      url: "/api/v1/transport/load-plans/evaluate",
      payload: { capacity: {}, items: body.items },
    });
    expect(emptyCapacity.statusCode).toBe(400);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/transport/load-plans/evaluate",
      payload: { capacity: { maxPieces: 1 }, items: [body.items[0], body.items[0]] },
    });
    expect(duplicate.statusCode).toBe(400);
  });

  it("requires transport:read", async () => {
    permissions = [];
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/transport/load-plans/evaluate",
      payload: body,
    });
    expect(response.statusCode).toBe(403);
  });
});
