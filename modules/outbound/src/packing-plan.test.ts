import { describe, expect, it } from "vitest";
import {
  PackingPlanInputSchema,
  planPacking,
  type PackingCartonInput,
  type PackingItemInput,
  type PackingPlan,
} from "./packing-plan.ts";

function carton(overrides: Partial<PackingCartonInput> & Pick<PackingCartonInput, "code">): PackingCartonInput {
  return {
    innerLengthCm: 10,
    innerWidthCm: 10,
    innerHeightCm: 10,
    maxWeightKg: 10,
    ...overrides,
  };
}

function item(overrides: Partial<PackingItemInput> & Pick<PackingItemInput, "sku">): PackingItemInput {
  return {
    quantity: 1,
    lengthCm: 1,
    widthCm: 1,
    heightCm: 1,
    weightKg: 1,
    ...overrides,
  };
}

function plan(cartons: PackingCartonInput[], items: PackingItemInput[]): PackingPlan {
  return planPacking({ cartons, items });
}

describe("PackingPlanInputSchema", () => {
  const validCarton = {
    code: " C1 ",
    innerLengthCm: 10,
    innerWidthCm: 10,
    innerHeightCm: 10,
    maxWeightKg: 5,
  };
  const validItem = {
    sku: " SKU-1 ",
    quantity: 1,
    lengthCm: 1,
    widthCm: 1,
    heightCm: 1,
    weightKg: 1,
  };

  it("trims codes and SKUs", () => {
    const parsed = PackingPlanInputSchema.parse({ cartons: [validCarton], items: [validItem] });
    expect(parsed.cartons[0]?.code).toBe("C1");
    expect(parsed.items[0]?.sku).toBe("SKU-1");
  });

  it("rejects empty arrays and exceeded limits", () => {
    expect(PackingPlanInputSchema.safeParse({ cartons: [], items: [validItem] }).success).toBe(false);
    expect(PackingPlanInputSchema.safeParse({ cartons: [validCarton], items: [] }).success).toBe(false);

    const tooManyCartons = Array.from({ length: 51 }, (_, index) =>
      carton({ code: `C${index}` }),
    );
    expect(PackingPlanInputSchema.safeParse({ cartons: tooManyCartons, items: [validItem] }).success).toBe(false);

    const tooManyItems = Array.from({ length: 201 }, (_, index) =>
      item({ sku: `SKU-${index}` }),
    );
    expect(PackingPlanInputSchema.safeParse({ cartons: [validCarton], items: tooManyItems }).success).toBe(false);
  });

  it("rejects duplicate carton codes and duplicate SKUs after trimming", () => {
    const duplicateCodes = PackingPlanInputSchema.safeParse({
      cartons: [validCarton, { ...validCarton, code: "C1" }],
      items: [validItem],
    });
    expect(duplicateCodes.success).toBe(false);
    expect(duplicateCodes.error?.issues[0]?.path).toEqual(["cartons", 1, "code"]);

    const duplicateSkus = PackingPlanInputSchema.safeParse({
      cartons: [validCarton],
      items: [validItem, { ...validItem, sku: "SKU-1" }],
    });
    expect(duplicateSkus.success).toBe(false);
    expect(duplicateSkus.error?.issues[0]?.path).toEqual(["items", 1, "sku"]);
  });

  it("requires positive dimensions and weights and a positive integer quantity", () => {
    const badCartons = [
      { ...validCarton, innerLengthCm: 0 },
      { ...validCarton, innerWidthCm: -1 },
      { ...validCarton, innerHeightCm: 0 },
      { ...validCarton, maxWeightKg: 0 },
    ];
    for (const badCarton of badCartons) {
      expect(PackingPlanInputSchema.safeParse({ cartons: [badCarton], items: [validItem] }).success).toBe(false);
    }

    const badItems = [
      { ...validItem, quantity: 0 },
      { ...validItem, quantity: 1.5 },
      { ...validItem, lengthCm: 0 },
      { ...validItem, widthCm: -1 },
      { ...validItem, heightCm: 0 },
      { ...validItem, weightKg: 0 },
      { ...validItem, sku: " " },
    ];
    for (const badItem of badItems) {
      expect(PackingPlanInputSchema.safeParse({ cartons: [validCarton], items: [badItem] }).success).toBe(false);
    }
  });
});

describe("planPacking", () => {
  it("rotates items to maximise units per carton and picks the smallest carton", () => {
    const small = carton({ code: "SMALL", innerLengthCm: 10, innerWidthCm: 10, innerHeightCm: 5 });
    const big = carton({ code: "BIG", innerLengthCm: 20, innerWidthCm: 20, innerHeightCm: 20 });

    // 2x5x10 only fits as 10x2x5: floor(10/10) * floor(10/2) * floor(5/5) = 5.
    const result = plan([big, small], [
      item({ sku: "ROTATED", quantity: 6, lengthCm: 2, widthCm: 5, heightCm: 10, weightKg: 1 }),
    ]);

    expect(result).toEqual({
      assignments: [
        {
          sku: "ROTATED",
          cartonCode: "SMALL",
          unitsPerCarton: 5,
          cartons: [5, 1],
          cartonCount: 2,
        },
      ],
      unpackable: [],
    });
  });

  it("caps units per carton by weight and fills full cartons first", () => {
    const result = plan([carton({ code: "C1", maxWeightKg: 5 })], [
      item({ sku: "HEAVY", quantity: 5, lengthCm: 2, widthCm: 2, heightCm: 2, weightKg: 2 }),
    ]);

    expect(result.assignments[0]).toMatchObject({
      unitsPerCarton: 2,
      cartons: [2, 2, 1],
      cartonCount: 3,
    });
  });

  it("handles exact decimal weight ratios", () => {
    const result = plan([carton({ code: "C1", maxWeightKg: 0.3 })], [
      item({ sku: "LIGHT", quantity: 4, weightKg: 0.1 }),
    ]);

    expect(result.assignments[0]).toMatchObject({
      unitsPerCarton: 3,
      cartons: [3, 1],
      cartonCount: 2,
    });
  });

  it("handles exact decimal dimension ratios", () => {
    const result = plan(
      [carton({ code: "C1", innerLengthCm: 0.3, innerWidthCm: 0.3, innerHeightCm: 0.3, maxWeightKg: 100 })],
      [item({ sku: "TINY", quantity: 30, lengthCm: 0.1, widthCm: 0.1, heightCm: 0.1, weightKg: 0.01 })],
    );

    expect(result.assignments[0]).toMatchObject({
      unitsPerCarton: 27,
      cartons: [27, 3],
      cartonCount: 2,
    });
  });

  it("breaks equal carton volumes by code lexicographically", () => {
    const result = plan(
      [
        carton({ code: "B", innerLengthCm: 10, innerWidthCm: 10, innerHeightCm: 10 }),
        carton({ code: "A", innerLengthCm: 10, innerWidthCm: 10, innerHeightCm: 10 }),
      ],
      [item({ sku: "SKU-1" })],
    );

    expect(result.assignments[0]?.cartonCode).toBe("A");
  });

  it("skips a small carton that is too light for the item and picks a bigger one", () => {
    const tiny = carton({ code: "TINY", innerLengthCm: 4, innerWidthCm: 4, innerHeightCm: 4, maxWeightKg: 1 });
    const large = carton({ code: "LARGE", innerLengthCm: 10, innerWidthCm: 10, innerHeightCm: 10, maxWeightKg: 5 });

    const result = plan([tiny, large], [
      item({ sku: "HEAVY", quantity: 3, lengthCm: 2, widthCm: 2, heightCm: 2, weightKg: 2 }),
    ]);

    expect(result.assignments[0]).toMatchObject({
      cartonCode: "LARGE",
      unitsPerCarton: 2,
      cartons: [2, 1],
      cartonCount: 2,
    });
  });

  it("accepts an item that exactly matches the carton dimensions and weight limit", () => {
    const result = plan([carton({ code: "EXACT", maxWeightKg: 2 })], [
      item({ sku: "EXACT", quantity: 1, lengthCm: 10, widthCm: 10, heightCm: 10, weightKg: 2 }),
    ]);

    expect(result.assignments).toEqual([
      { sku: "EXACT", cartonCode: "EXACT", unitsPerCarton: 1, cartons: [1], cartonCount: 1 },
    ]);
  });

  it("reports overweight and oversized SKUs with weight taking precedence", () => {
    const result = plan([carton({ code: "C1", maxWeightKg: 5 })], [
      item({ sku: "WEIGHT-ONLY", weightKg: 6 }),
      item({ sku: "BOTH", lengthCm: 50, widthCm: 50, heightCm: 50, weightKg: 6 }),
      item({ sku: "SIZE-ONLY", lengthCm: 50, widthCm: 50, heightCm: 50, weightKg: 1 }),
    ]);

    expect(result.assignments).toEqual([]);
    expect(result.unpackable).toEqual([
      { sku: "BOTH", reason: "weight" },
      { sku: "SIZE-ONLY", reason: "size" },
      { sku: "WEIGHT-ONLY", reason: "weight" },
    ]);
  });

  it("returns assignments and unpackable entries sorted by SKU regardless of input order", () => {
    const cartons = [carton({ code: "C1" })];
    const items = [
      item({ sku: "SKU-C", lengthCm: 50, widthCm: 50, heightCm: 50 }),
      item({ sku: "SKU-A", quantity: 2 }),
      item({ sku: "SKU-B", quantity: 1 }),
    ];

    const forward = plan(cartons, items);
    const reverse = plan(cartons, [...items].reverse());

    expect(forward).toEqual(reverse);
    expect(forward.assignments.map((assignment) => assignment.sku)).toEqual(["SKU-A", "SKU-B"]);
    expect(forward.unpackable).toEqual([{ sku: "SKU-C", reason: "size" }]);
  });

  it("chooses a carton per SKU independently", () => {
    const small = carton({ code: "SMALL", innerLengthCm: 2, innerWidthCm: 2, innerHeightCm: 2 });
    const large = carton({ code: "LARGE", innerLengthCm: 10, innerWidthCm: 10, innerHeightCm: 10 });

    const result = plan([large, small], [
      item({ sku: "BIG-ITEM", quantity: 2, lengthCm: 5, widthCm: 5, heightCm: 5 }),
      item({ sku: "SMALL-ITEM", quantity: 2 }),
    ]);

    expect(result.assignments).toEqual([
      { sku: "BIG-ITEM", cartonCode: "LARGE", unitsPerCarton: 8, cartons: [2], cartonCount: 1 },
      { sku: "SMALL-ITEM", cartonCode: "SMALL", unitsPerCarton: 8, cartons: [2], cartonCount: 1 },
    ]);
  });
});
