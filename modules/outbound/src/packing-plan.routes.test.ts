import { describe, expect, it } from "vitest";
import type { Permission, Principal } from "@logistics/contracts";
import { createOutboundTestApp, createTestContext } from "./test-database.ts";

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function principalWith(permissions: Permission[]): Principal {
  return { userId, tenantId, username: "warehouse-user", roles: ["warehouse"], permissions };
}

async function buildApp(principal: Principal | null) {
  const ctx = createTestContext({ defaultTenantId: tenantId, ports: {} });
  return createOutboundTestApp(ctx, principal);
}

const cartons = [
  { code: "SMALL", innerLengthCm: 10, innerWidthCm: 10, innerHeightCm: 10, maxWeightKg: 5 },
  { code: "LARGE", innerLengthCm: 20, innerWidthCm: 20, innerHeightCm: 20, maxWeightKg: 20 },
];

const payload = {
  cartons,
  items: [
    { sku: "SKU-D", quantity: 1, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: 30 },
    { sku: "SKU-B", quantity: 5, lengthCm: 2, widthCm: 2, heightCm: 2, weightKg: 1 },
    { sku: "SKU-C", quantity: 1, lengthCm: 50, widthCm: 50, heightCm: 50, weightKg: 1 },
    { sku: "SKU-A", quantity: 10, lengthCm: 2, widthCm: 2, heightCm: 2, weightKg: 1 },
  ],
};

describe("POST /api/v1/outbound/packing-plan", () => {
  it("returns a deterministic plan sorted by SKU", async () => {
    const app = await buildApp(principalWith(["warehouse:read"]));
    try {
      const first = await app.inject({ method: "POST", url: "/api/v1/outbound/packing-plan", payload });
      const second = await app.inject({ method: "POST", url: "/api/v1/outbound/packing-plan", payload });

      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({
        assignments: [
          {
            sku: "SKU-A",
            cartonCode: "SMALL",
            unitsPerCarton: 5,
            cartons: [5, 5],
            cartonCount: 2,
          },
          {
            sku: "SKU-B",
            cartonCode: "SMALL",
            unitsPerCarton: 5,
            cartons: [5],
            cartonCount: 1,
          },
        ],
        unpackable: [
          { sku: "SKU-C", reason: "size" },
          { sku: "SKU-D", reason: "weight" },
        ],
      });
      expect(second.json()).toEqual(first.json());
    } finally {
      await app.close();
    }
  });

  it("rejects invalid request bodies with 400", async () => {
    const app = await buildApp(principalWith(["warehouse:read"]));
    const invalidBodies: unknown[] = [
      {},
      { cartons: [], items: [] },
      { cartons, items: [] },
      { cartons: [], items: payload.items },
      {
        cartons: [...cartons, { ...cartons[0], code: "SMALL" }],
        items: [{ sku: "SKU-1", quantity: 1, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: 1 }],
      },
      {
        cartons,
        items: [
          { sku: "SKU-1", quantity: 1, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: 1 },
          { sku: " SKU-1 ", quantity: 2, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: 1 },
        ],
      },
      {
        cartons: [{ ...cartons[0], innerLengthCm: 0 }],
        items: [{ sku: "SKU-1", quantity: 1, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: 1 }],
      },
      {
        cartons,
        items: [{ sku: "SKU-1", quantity: 0, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: 1 }],
      },
      {
        cartons,
        items: [{ sku: "SKU-1", quantity: 1.5, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: 1 }],
      },
      {
        cartons,
        items: [{ sku: "SKU-1", quantity: 1, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: -1 }],
      },
      {
        cartons: Array.from({ length: 51 }, (_, index) => ({ ...cartons[0], code: `C${index}` })),
        items: [{ sku: "SKU-1", quantity: 1, lengthCm: 1, widthCm: 1, heightCm: 1, weightKg: 1 }],
      },
      {
        cartons,
        items: Array.from({ length: 201 }, (_, index) => ({
          sku: `SKU-${index}`,
          quantity: 1,
          lengthCm: 1,
          widthCm: 1,
          heightCm: 1,
          weightKg: 1,
        })),
      },
    ];

    try {
      for (const invalid of invalidBodies) {
        const response = await app.inject({
          method: "POST",
          url: "/api/v1/outbound/packing-plan",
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
        url: "/api/v1/outbound/packing-plan",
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
        url: "/api/v1/outbound/packing-plan",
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
