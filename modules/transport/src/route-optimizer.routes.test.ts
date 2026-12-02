import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Permission, Principal } from "@logistics/contracts";
import { createTransportTestApp } from "./test-support.ts";

describe("POST /api/v1/transport/routes/optimize", () => {
  let app: FastifyInstance;
  let permissions: Permission[];
  const principal: Principal = {
    userId: "00000000-0000-4000-8000-000000000001",
    tenantId: "00000000-0000-4000-8000-000000000002",
    username: "route-test",
    roles: ["staff"],
    permissions: [],
  };

  beforeEach(async () => {
    permissions = ["transport:read"];
    app = await createTransportTestApp({
      pool: {} as Pool,
      getPrincipal: () => ({ ...principal, permissions }),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const body = {
    start: { lat: 31.2, lon: 121.4 },
    stops: [
      { id: "s1", lat: 31.2304, lon: 121.4737 },
      { id: "s2", lat: 31.3, lon: 121.6 },
      { id: "s3", lat: 31.1, lon: 121.3 },
    ],
    returnToStart: true,
  };

  it("returns the optimised order, legs and total distance", async () => {
    const response = await app.inject({ method: "POST", url: "/api/v1/transport/routes/optimize", payload: body });
    expect(response.statusCode).toBe(200);
    const result = response.json();
    expect([...result.order].sort()).toEqual(["s1", "s2", "s3"]);
    expect(result.returnToStart).toBe(true);
    expect(result.legs).toHaveLength(body.stops.length + 1);
    expect(result.legs[0].fromId).toBeNull();
    expect(result.legs.at(-1).toId).toBeNull();
    expect(result.totalDistanceKm).toBeGreaterThan(0);

    const again = await app.inject({ method: "POST", url: "/api/v1/transport/routes/optimize", payload: body });
    expect(again.json()).toEqual(result);
  });

  it("rejects invalid stops", async () => {
    const tooFew = await app.inject({
      method: "POST",
      url: "/api/v1/transport/routes/optimize",
      payload: { stops: [{ id: "s1", lat: 0, lon: 0 }] },
    });
    expect(tooFew.statusCode).toBe(400);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/transport/routes/optimize",
      payload: { stops: [{ id: "s1", lat: 0, lon: 0 }, { id: "s1", lat: 1, lon: 1 }] },
    });
    expect(duplicate.statusCode).toBe(400);

    const outOfRange = await app.inject({
      method: "POST",
      url: "/api/v1/transport/routes/optimize",
      payload: { stops: [{ id: "s1", lat: 0, lon: 0 }, { id: "s2", lat: 0, lon: 200 }] },
    });
    expect(outOfRange.statusCode).toBe(400);
  });

  it("requires transport:read", async () => {
    permissions = [];
    const response = await app.inject({ method: "POST", url: "/api/v1/transport/routes/optimize", payload: body });
    expect(response.statusCode).toBe(403);
  });
});
