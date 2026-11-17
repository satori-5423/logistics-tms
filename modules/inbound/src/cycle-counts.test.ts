import { describe, expect, it } from "vitest";
import {
  CreateCycleCountInputSchema,
  CycleCountStatusSchema,
  ListCycleCountsQuerySchema,
  UpdateCycleCountLineInputSchema,
} from "./cycle-counts.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";
const itemId = "33333333-3333-4333-8333-333333333333";

describe("CreateCycleCountInputSchema", () => {
  it("accepts a warehouse with optional item filter", () => {
    expect(CreateCycleCountInputSchema.parse({ warehouseId })).toEqual({ warehouseId });
    expect(CreateCycleCountInputSchema.parse({ warehouseId, itemIds: [itemId] })).toEqual({
      warehouseId,
      itemIds: [itemId],
    });
  });

  it("rejects an empty item filter and malformed ids", () => {
    expect(CreateCycleCountInputSchema.safeParse({ warehouseId, itemIds: [] }).success).toBe(false);
    expect(CreateCycleCountInputSchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
    expect(CreateCycleCountInputSchema.safeParse({ warehouseId, itemIds: ["nope"] }).success).toBe(false);
  });
});

describe("UpdateCycleCountLineInputSchema", () => {
  it("accepts a non-negative counted quantity", () => {
    expect(UpdateCycleCountLineInputSchema.parse({ countedQuantity: 0 })).toEqual({
      countedQuantity: 0,
    });
    expect(UpdateCycleCountLineInputSchema.parse({ countedQuantity: 12 })).toEqual({
      countedQuantity: 12,
    });
  });

  it("rejects negative and non-integer quantities", () => {
    expect(UpdateCycleCountLineInputSchema.safeParse({ countedQuantity: -1 }).success).toBe(false);
    expect(UpdateCycleCountLineInputSchema.safeParse({ countedQuantity: 1.5 }).success).toBe(false);
    expect(UpdateCycleCountLineInputSchema.safeParse({}).success).toBe(false);
  });
});

describe("ListCycleCountsQuerySchema", () => {
  it("accepts an empty filter, warehouse and status", () => {
    expect(ListCycleCountsQuerySchema.parse({})).toEqual({});
    expect(ListCycleCountsQuerySchema.parse({ warehouseId }).warehouseId).toBe(warehouseId);
    expect(ListCycleCountsQuerySchema.parse({ status: "COUNTING" }).status).toBe("COUNTING");
  });

  it("rejects an unknown status and malformed warehouse", () => {
    expect(ListCycleCountsQuerySchema.safeParse({ status: "OPEN" }).success).toBe(false);
    expect(ListCycleCountsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("CycleCountStatusSchema", () => {
  it("allows the lifecycle states", () => {
    for (const status of ["DRAFT", "COUNTING", "REVIEW", "COMPLETED", "CANCELLED"]) {
      expect(CycleCountStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(CycleCountStatusSchema.safeParse("APPROVED").success).toBe(false);
  });
});
