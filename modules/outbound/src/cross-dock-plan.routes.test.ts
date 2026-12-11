import { describe, expect, it } from "vitest";
import type { Permission, Principal } from "@logistics/contracts";
import { createOutboundTestApp, createTestContext } from "./test-database.ts";

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const itemA = "11111111-1111-4111-8111-111111111111";
const itemB = "22222222-2222-4222-8222-222222222222";
const order1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const order2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function principalWith(permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(principal: Principal | null) {
  const ctx = createTestContext({ defaultTenantId: tenantId, ports: {} });
  return createOutboundTestApp(ctx, principal);
}

const payload = {
  inbound: [
    { itemId: itemA, quantity: 5, batch: "B1" },
    { itemId: itemB, quantity: 2 },
  ],
  outbound: [
    { orderId: order1, itemId: itemA, quantity: 7 },
    { orderId: order1, itemId: itemB, quantity: 1, batch: "B2" },
    { orderId: order2, itemId: itemB, quantity: 1 },
  ],
};

describe("POST /api/v1/outbound/cross-dock-plan", () => {
  it("returns a deterministic cross-dock plan", async () => {
    const app = await buildApp(principalWith(["warehouse:read"]));
    try {
      const first = await app.inject({ method: "POST", url: "/api/v1/outbound/cross-dock-plan", payload });
      const second = await app.inject({ method: "POST", url: "/api/v1/outbound/cross-dock-plan", payload });

      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({
        matches: [
          { orderId: order1, itemId: itemA, batch: "B1", quantity: 5 },
          { orderId: order2, itemId: itemB, batch: "", quantity: 1 },
        ],
        shortfalls: [
          { orderId: order1, itemId: itemA, batch: "", quantity: 2 },
          { orderId: order1, itemId: itemB, batch: "B2", quantity: 1 },
        ],
        remainingInbound: [{ itemId: itemB, batch: "", quantity: 1 }],
        summary: { matchedQuantity: 6, shortfallQuantity: 3, remainingQuantity: 1 },
      });
      expect(second.json()).toEqual(first.json());
    } finally {
      await app.close();
    }
  });

  it("rejects invalid request bodies with 400", async () => {
    const app = await buildApp(principalWith(["warehouse:read"]));
    const validInbound = payload.inbound[0];
    const validOutbound = payload.outbound[0];
    const invalidBodies: unknown[] = [
      {},
      { inbound: [], outbound: [validOutbound] },
      { inbound: [validInbound], outbound: [] },
      { ...payload, extra: true },
      { inbound: [{ ...validInbound, extra: true }], outbound: [validOutbound] },
      { inbound: [validInbound], outbound: [{ ...validOutbound, extra: true }] },
      { inbound: [{ ...validInbound, itemId: "nope" }], outbound: [validOutbound] },
      { inbound: [validInbound], outbound: [{ ...validOutbound, orderId: "nope" }] },
      { inbound: [validInbound], outbound: [{ ...validOutbound, itemId: "nope" }] },
      { inbound: [{ ...validInbound, quantity: 0 }], outbound: [validOutbound] },
      { inbound: [validInbound], outbound: [{ ...validOutbound, quantity: 1_000_001 }] },
      { inbound: [validInbound], outbound: [{ ...validOutbound, quantity: 1.5 }] },
      { inbound: [{ ...validInbound, batch: "x".repeat(65) }], outbound: [validOutbound] },
      { inbound: [validInbound], outbound: [{ ...validOutbound, batch: "x".repeat(65) }] },
      { inbound: [{ itemId: itemA, quantity: 1 }], outbound: [validOutbound], inbound2: [] },
      { inbound: [{ itemId: itemA }], outbound: [validOutbound] },
      { inbound: [{ itemId: itemA, quantity: 1 }], outbound: [{ orderId: order1, quantity: 1 }] },
      {
        inbound: Array.from({ length: 501 }, () => validInbound),
        outbound: [validOutbound],
      },
      {
        inbound: [validInbound],
        outbound: Array.from({ length: 501 }, () => validOutbound),
      },
    ];

    try {
      for (const invalid of invalidBodies) {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/outbound/cross-dock-plan",
          payload: invalid as Record<string, unknown>,
        });
        expect(response.statusCode).toBe(400);
        expect(response.json().error.code).toBe("VALIDATION_FAILED");
      }
    } finally {
      await app.close();
    }
  });

  it("requires authentication and warehouse:read", async () => {
    const anonymous = await buildApp(null);
    try {
      const response = await anonymous.inject({
        method: "POST",
        url: "/api/v1/outbound/cross-dock-plan",
        payload,
      });
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe("UNAUTHORIZED");
    } finally {
      await anonymous.close();
    }

    const forbidden = await buildApp(principalWith([]));
    try {
      const response = await forbidden.inject({
        method: "POST",
        url: "/api/v1/outbound/cross-dock-plan",
        payload,
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error).toMatchObject({
        code: "FORBIDDEN",
        message: "missing permission: warehouse:read",
      });
    } finally {
      await forbidden.close();
    }
  });
});
