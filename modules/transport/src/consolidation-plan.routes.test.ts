import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Permission, Principal } from "@logistics/contracts";
import { createTransportTestApp } from "./test-support.ts";

describe("POST /api/v1/transport/consolidation-plan", () => {
  let app: FastifyInstance;
  let permissions: Permission[];
  let anonymous: boolean;
  const principal: Principal = {
    userId: "00000000-0000-4000-8000-000000000001",
    tenantId: "00000000-0000-4000-8000-000000000002",
    username: "consolidation-test",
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
    capacity: { maxWeightKg: 10 },
    waybills: [
      { waybillNo: "w1", destinationCity: "Ningbo", readyAt: "2026-12-16T01:00:00Z", weightKg: 6, volumeM3: 0, pieces: 1 },
      { waybillNo: "w2", destinationCity: "Ningbo", readyAt: "2026-12-16T02:00:00Z", weightKg: 6, volumeM3: 0, pieces: 1 },
    ],
  };

  it("returns the consolidation plan deterministically", async () => {
    const first = await app.inject({ method: "POST", url: "/api/v1/transport/consolidation-plan", payload: body });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      loads: [
        {
          destinationCity: "Ningbo",
          waybills: [
            {
              waybillNo: "w1",
              destinationCity: "Ningbo",
              readyAt: "2026-12-16T01:00:00Z",
              weightKg: 6,
              volumeM3: 0,
              pieces: 1,
            },
          ],
          totals: { weightKg: 6, volumeM3: 0, pieces: 1 },
          utilization: { weightKg: 0.6, volumeM3: null, pieces: null },
        },
        {
          destinationCity: "Ningbo",
          waybills: [
            {
              waybillNo: "w2",
              destinationCity: "Ningbo",
              readyAt: "2026-12-16T02:00:00Z",
              weightKg: 6,
              volumeM3: 0,
              pieces: 1,
            },
          ],
          totals: { weightKg: 6, volumeM3: 0, pieces: 1 },
          utilization: { weightKg: 0.6, volumeM3: null, pieces: null },
        },
      ],
      unassigned: [],
    });

    const second = await app.inject({ method: "POST", url: "/api/v1/transport/consolidation-plan", payload: body });
    expect(second.json()).toEqual(first.json());
  });

  it("rejects invalid requests", async () => {
    for (const payload of [
      { capacity: {}, waybills: body.waybills },
      { capacity: { maxWeightKg: 10 }, waybills: [] },
      { capacity: { maxWeightKg: 10 }, waybills: [body.waybills[0], body.waybills[0]] },
      { capacity: { maxWeightKg: 10 }, waybills: [{ ...body.waybills[0], weightKg: -1 }] },
      { capacity: { maxWeightKg: 10 }, waybills: [{ ...body.waybills[0], pieces: 1.5 }] },
    ]) {
      const response = await app.inject({ method: "POST", url: "/api/v1/transport/consolidation-plan", payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("VALIDATION_FAILED");
    }
  });

  it("requires an authenticated caller with transport:read", async () => {
    anonymous = true;
    const unauthenticated = await app.inject({
      method: "POST",
      url: "/api/v1/transport/consolidation-plan",
      payload: body,
    });
    expect(unauthenticated.statusCode).toBe(401);

    anonymous = false;
    permissions = [];
    const forbidden = await app.inject({
      method: "POST",
      url: "/api/v1/transport/consolidation-plan",
      payload: body,
    });
    expect(forbidden.statusCode).toBe(403);
  });
});
