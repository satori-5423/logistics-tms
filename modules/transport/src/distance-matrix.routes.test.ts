import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Permission, Principal } from "@logistics/contracts";
import { createTransportTestApp } from "./test-support.ts";

describe("POST /api/v1/transport/distance-matrix", () => {
  let app: FastifyInstance;
  let permissions: Permission[];
  let anonymous: boolean;
  const principal: Principal = {
    userId: "00000000-0000-4000-8000-000000000001",
    tenantId: "00000000-0000-4000-8000-000000000002",
    username: "distance-test",
    roles: ["staff"],
    permissions: [],
  };

  beforeEach(async () => {
    permissions = ["transport:read"];
    anonymous = false;
    app = await createTransportTestApp({
      pool: {} as Pool,
      getPrincipal: () => (anonymous ? null : { ...principal, permissions }),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const body = {
    points: [
      { id: "shanghai", latitude: 31.2304, longitude: 121.4737 },
      { id: "beijing", latitude: 39.9042, longitude: 116.4074 },
      { id: "ningbo", latitude: 29.8683, longitude: 121.544 },
    ],
  };

  it("returns the symmetric distance matrix in input order", async () => {
    const response = await app.inject({ method: "POST", url: "/api/v1/transport/distance-matrix", payload: body });
    expect(response.statusCode).toBe(200);
    const result = response.json();
    expect(result.ids).toEqual(["shanghai", "beijing", "ningbo"]);
    expect(result.km).toHaveLength(3);
    expect(result.km[0][0]).toBe(0);
    expect(result.km[0][1]).toBeCloseTo(1067.312, 3);
    expect(result.km[0][1]).toBe(result.km[1][0]);
    expect(result.km[2][2]).toBe(0);
  });

  it("is deterministic for repeated identical requests", async () => {
    const first = await app.inject({ method: "POST", url: "/api/v1/transport/distance-matrix", payload: body });
    const second = await app.inject({ method: "POST", url: "/api/v1/transport/distance-matrix", payload: body });
    expect(second.json()).toEqual(first.json());
  });

  it("rejects invalid point lists", async () => {
    for (const payload of [
      { points: [{ id: "a", latitude: 0, longitude: 0 }] },
      { points: [body.points[0], body.points[0]] },
      { points: [body.points[0], { id: "bad", latitude: 91, longitude: 0 }] },
      { points: [body.points[0], { id: "bad", latitude: 0, longitude: -181 }] },
      { points: [body.points[0], { id: "", latitude: 0, longitude: 0 }] },
      { points: [body.points[0], { id: "bad", latitude: null, longitude: 0 }] },
    ]) {
      const response = await app.inject({ method: "POST", url: "/api/v1/transport/distance-matrix", payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("VALIDATION_FAILED");
    }
  });

  it("requires an authenticated caller with transport:read", async () => {
    anonymous = true;
    const unauthenticated = await app.inject({
      method: "POST",
      url: "/api/v1/transport/distance-matrix",
      payload: body,
    });
    expect(unauthenticated.statusCode).toBe(401);

    anonymous = false;
    permissions = [];
    const forbidden = await app.inject({ method: "POST", url: "/api/v1/transport/distance-matrix", payload: body });
    expect(forbidden.statusCode).toBe(403);
  });
});
