import { describe, expect, it } from "vitest";
import {
  CreateSerialsInputSchema,
  ListSerialsQuerySchema,
  SerialNoSchema,
} from "./serials.ts";

const stockId = "11111111-1111-4111-8111-111111111111";
const itemId = "22222222-2222-4222-8222-222222222222";
const warehouseId = "33333333-3333-4333-8333-333333333333";

describe("SerialNoSchema", () => {
  it("trims and validates length", () => {
    expect(SerialNoSchema.parse("  SN-001  ")).toBe("SN-001");
    expect(SerialNoSchema.safeParse("").success).toBe(false);
    expect(SerialNoSchema.safeParse("   ").success).toBe(false);
    expect(SerialNoSchema.safeParse("x".repeat(121)).success).toBe(false);
    expect(SerialNoSchema.safeParse("x".repeat(120)).success).toBe(true);
  });
});

describe("CreateSerialsInputSchema", () => {
  it("accepts 1..200 trimmed serials", () => {
    expect(
      CreateSerialsInputSchema.parse({ stockId, serials: ["  A  ", "B"] }),
    ).toEqual({ stockId, serials: ["A", "B"] });
    expect(
      CreateSerialsInputSchema.parse({
        stockId,
        serials: Array.from({ length: 200 }, (_, index) => `SN-${index}`),
      }).serials,
    ).toHaveLength(200);
  });

  it("rejects bad stock, empty list, too many serials and blank entries", () => {
    expect(CreateSerialsInputSchema.safeParse({ stockId: "nope", serials: ["A"] }).success).toBe(false);
    expect(CreateSerialsInputSchema.safeParse({ stockId, serials: [] }).success).toBe(false);
    expect(
      CreateSerialsInputSchema.safeParse({
        stockId,
        serials: Array.from({ length: 201 }, (_, index) => `SN-${index}`),
      }).success,
    ).toBe(false);
    expect(CreateSerialsInputSchema.safeParse({ stockId, serials: ["A", "   "] }).success).toBe(false);
    expect(CreateSerialsInputSchema.safeParse({ stockId, serials: ["x".repeat(121)] }).success).toBe(false);
    expect(CreateSerialsInputSchema.safeParse({ stockId, serials: "A" }).success).toBe(false);
  });
});

describe("ListSerialsQuerySchema", () => {
  it("accepts filters and trims serialNo", () => {
    expect(ListSerialsQuerySchema.parse({})).toEqual({});
    expect(
      ListSerialsQuerySchema.parse({
        serialNo: "  SN-001 ",
        stockId,
        itemId,
        warehouseId,
        status: "IN_STOCK",
      }),
    ).toEqual({
      serialNo: "SN-001",
      stockId,
      itemId,
      warehouseId,
      status: "IN_STOCK",
    });
  });

  it("rejects bad uuid, status and blank serialNo", () => {
    expect(ListSerialsQuerySchema.safeParse({ stockId: "nope" }).success).toBe(false);
    expect(ListSerialsQuerySchema.safeParse({ itemId: "nope" }).success).toBe(false);
    expect(ListSerialsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
    expect(ListSerialsQuerySchema.safeParse({ status: "LOST" }).success).toBe(false);
    expect(ListSerialsQuerySchema.safeParse({ serialNo: "   " }).success).toBe(false);
  });
});
