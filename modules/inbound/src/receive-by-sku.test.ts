import { describe, expect, it } from "vitest";
import { ReceiveBySkuInputSchema } from "./receive-by-sku.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

function payload(overrides: Record<string, unknown> = {}) {
  return { warehouseId, sku: "SKU-1", quantity: 5, ...overrides };
}

describe("ReceiveBySkuInputSchema", () => {
  it("accepts a minimal payload and trims the SKU", () => {
    const parsed = ReceiveBySkuInputSchema.parse(payload({ sku: "  SKU-1  " }));
    expect(parsed).toEqual({ warehouseId, sku: "SKU-1", quantity: 5 });
  });

  it("accepts optional batch and expiry date", () => {
    const parsed = ReceiveBySkuInputSchema.parse(
      payload({ batch: "B2026-01", expiryDate: "2027-01-31" }),
    );
    expect(parsed).toMatchObject({ batch: "B2026-01", expiryDate: "2027-01-31" });
  });

  it("rejects a non-positive or non-integer quantity", () => {
    expect(ReceiveBySkuInputSchema.safeParse(payload({ quantity: 0 })).success).toBe(false);
    expect(ReceiveBySkuInputSchema.safeParse(payload({ quantity: -2 })).success).toBe(false);
    expect(ReceiveBySkuInputSchema.safeParse(payload({ quantity: 1.5 })).success).toBe(false);
    expect(ReceiveBySkuInputSchema.safeParse(payload({ quantity: "5" })).success).toBe(false);
  });

  it("rejects an empty SKU and a malformed warehouse id", () => {
    expect(ReceiveBySkuInputSchema.safeParse(payload({ sku: "   " })).success).toBe(false);
    expect(ReceiveBySkuInputSchema.safeParse(payload({ sku: "S".repeat(65) })).success).toBe(false);
    expect(ReceiveBySkuInputSchema.safeParse(payload({ warehouseId: "not-a-uuid" })).success).toBe(false);
    expect(ReceiveBySkuInputSchema.safeParse({}).success).toBe(false);
  });

  it("rejects a malformed expiry date", () => {
    expect(ReceiveBySkuInputSchema.safeParse(payload({ expiryDate: "31/01/2027" })).success).toBe(false);
  });
});
