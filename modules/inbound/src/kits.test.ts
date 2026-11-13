import { describe, expect, it } from "vitest";
import {
  CreateKitInputSchema,
  KitOperationInputSchema,
  UpdateKitInputSchema,
} from "./kits.ts";

const kitItemId = "22222222-2222-4222-8222-222222222222";
const componentId = "33333333-3333-4333-8333-333333333333";
const warehouseId = "44444444-4444-4444-8444-444444444444";

describe("CreateKitInputSchema", () => {
  it("accepts a kit item and components", () => {
    expect(
      CreateKitInputSchema.parse({
        kitItemId,
        components: [{ itemId: componentId, quantity: 2 }],
      }),
    ).toEqual({ kitItemId, components: [{ itemId: componentId, quantity: 2 }] });
  });

  it("rejects empty components and non-positive quantities", () => {
    expect(CreateKitInputSchema.safeParse({ kitItemId, components: [] }).success).toBe(false);
    for (const quantity of [0, -1, 1.5]) {
      expect(
        CreateKitInputSchema.safeParse({ kitItemId, components: [{ itemId: componentId, quantity }] })
          .success,
      ).toBe(false);
    }
  });

  it("rejects malformed ids and missing fields", () => {
    expect(
      CreateKitInputSchema.safeParse({ kitItemId: "nope", components: [{ itemId: componentId, quantity: 1 }] })
        .success,
    ).toBe(false);
    expect(
      CreateKitInputSchema.safeParse({ kitItemId, components: [{ itemId: "nope", quantity: 1 }] }).success,
    ).toBe(false);
    expect(CreateKitInputSchema.safeParse({}).success).toBe(false);
  });
});

describe("UpdateKitInputSchema", () => {
  it("accepts a replacement component list", () => {
    expect(UpdateKitInputSchema.parse({ components: [{ itemId: componentId, quantity: 3 }] })).toEqual({
      components: [{ itemId: componentId, quantity: 3 }],
    });
  });

  it("rejects an empty or invalid component list", () => {
    expect(UpdateKitInputSchema.safeParse({ components: [] }).success).toBe(false);
    expect(
      UpdateKitInputSchema.safeParse({ components: [{ itemId: componentId, quantity: 0 }] }).success,
    ).toBe(false);
  });
});

describe("KitOperationInputSchema", () => {
  it("accepts a positive quantity and warehouse", () => {
    expect(KitOperationInputSchema.parse({ warehouseId, quantity: 2 })).toEqual({
      warehouseId,
      quantity: 2,
    });
  });

  it("rejects a non-positive quantity and malformed warehouse", () => {
    expect(KitOperationInputSchema.safeParse({ warehouseId, quantity: 0 }).success).toBe(false);
    expect(KitOperationInputSchema.safeParse({ warehouseId: "nope", quantity: 1 }).success).toBe(false);
    expect(KitOperationInputSchema.safeParse({ quantity: 1 }).success).toBe(false);
  });
});
