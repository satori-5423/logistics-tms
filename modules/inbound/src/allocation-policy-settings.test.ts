import { describe, expect, it } from "vitest";
import {
  AllocationPolicyQuerySchema,
  AllocationStrategySchema,
  PutAllocationPolicyInputSchema,
} from "./allocation-policy-settings.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

describe("AllocationStrategySchema", () => {
  it("allows FEFO, FIFO and LIFO", () => {
    for (const strategy of ["FEFO", "FIFO", "LIFO"]) {
      expect(AllocationStrategySchema.safeParse(strategy).success).toBe(true);
    }
    expect(AllocationStrategySchema.safeParse("FIF0").success).toBe(false);
  });
});

describe("PutAllocationPolicyInputSchema", () => {
  it("accepts the tenant default, an explicit null and a warehouse override", () => {
    expect(PutAllocationPolicyInputSchema.parse({ strategy: "FIFO" })).toEqual({ strategy: "FIFO" });
    expect(PutAllocationPolicyInputSchema.parse({ warehouseId: null, strategy: "LIFO" })).toEqual({
      warehouseId: null,
      strategy: "LIFO",
    });
    expect(PutAllocationPolicyInputSchema.parse({ warehouseId, strategy: "FEFO" })).toEqual({
      warehouseId,
      strategy: "FEFO",
    });
  });

  it("rejects an unknown strategy or malformed warehouse id", () => {
    expect(PutAllocationPolicyInputSchema.safeParse({ strategy: "NEAREST" }).success).toBe(false);
    expect(
      PutAllocationPolicyInputSchema.safeParse({ warehouseId: "nope", strategy: "FIFO" }).success,
    ).toBe(false);
    expect(PutAllocationPolicyInputSchema.safeParse({}).success).toBe(false);
  });
});

describe("AllocationPolicyQuerySchema", () => {
  it("accepts an empty query and a warehouse id", () => {
    expect(AllocationPolicyQuerySchema.parse({})).toEqual({});
    expect(AllocationPolicyQuerySchema.parse({ warehouseId })).toEqual({ warehouseId });
  });

  it("rejects a malformed warehouse id", () => {
    expect(AllocationPolicyQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});
