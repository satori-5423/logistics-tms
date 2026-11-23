import { describe, expect, it } from "vitest";
import {
  AssignStockLocationInputSchema,
  CreateLocationInputSchema,
  ListLocationsQuerySchema,
  StockListQuerySchema,
  UpdateLocationInputSchema,
} from "./locations.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";
const locationId = "33333333-3333-4333-8333-333333333333";

describe("CreateLocationInputSchema", () => {
  it("accepts and trims a location with zone and capacity", () => {
    expect(
      CreateLocationInputSchema.parse({
        warehouseId,
        code: "  A-01  ",
        name: "  Aisle 1  ",
        zone: "  COLD  ",
        capacity: 100,
      }),
    ).toEqual({ warehouseId, code: "A-01", name: "Aisle 1", zone: "COLD", capacity: 100 });
  });

  it("rejects empty text and malformed warehouses", () => {
    expect(
      CreateLocationInputSchema.safeParse({ warehouseId, code: " ", name: "Aisle" }).success,
    ).toBe(false);
    expect(
      CreateLocationInputSchema.safeParse({ warehouseId, code: "A-01", name: " " }).success,
    ).toBe(false);
    expect(
      CreateLocationInputSchema.safeParse({ warehouseId: "nope", code: "A-01", name: "Aisle" }).success,
    ).toBe(false);
  });
});

describe("UpdateLocationInputSchema", () => {
  it("accepts partial updates including archive", () => {
    expect(UpdateLocationInputSchema.parse({ name: "B" })).toEqual({ name: "B" });
    expect(UpdateLocationInputSchema.parse({ active: false })).toEqual({ active: false });
    expect(UpdateLocationInputSchema.parse({ code: "B-02", name: "B", active: true })).toEqual({
      code: "B-02",
      name: "B",
      active: true,
    });
  });

  it("accepts zone changes and a cleared capacity", () => {
    expect(UpdateLocationInputSchema.parse({ zone: "DRY", capacity: null })).toEqual({
      zone: "DRY",
      capacity: null,
    });
    expect(UpdateLocationInputSchema.parse({ capacity: 0 })).toEqual({ capacity: 0 });
  });

  it("rejects an empty update, invalid text and negative capacity", () => {
    expect(UpdateLocationInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateLocationInputSchema.safeParse({ code: " " }).success).toBe(false);
    expect(UpdateLocationInputSchema.safeParse({ name: "" }).success).toBe(false);
    expect(UpdateLocationInputSchema.safeParse({ capacity: -1 }).success).toBe(false);
    expect(
      CreateLocationInputSchema.safeParse({ warehouseId, code: "A", name: "A", capacity: -1 }).success,
    ).toBe(false);
  });
});

describe("ListLocationsQuerySchema", () => {
  it("accepts an empty filter and a warehouse", () => {
    expect(ListLocationsQuerySchema.parse({})).toEqual({});
    expect(ListLocationsQuerySchema.parse({ warehouseId })).toEqual({ warehouseId });
  });

  it("rejects a malformed warehouse", () => {
    expect(ListLocationsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("AssignStockLocationInputSchema", () => {
  it("accepts a location id or null", () => {
    expect(AssignStockLocationInputSchema.parse({ locationId })).toEqual({ locationId });
    expect(AssignStockLocationInputSchema.parse({ locationId: null })).toEqual({ locationId: null });
  });

  it("rejects a missing or malformed location id", () => {
    expect(AssignStockLocationInputSchema.safeParse({}).success).toBe(false);
    expect(AssignStockLocationInputSchema.safeParse({ locationId: "nope" }).success).toBe(false);
  });
});

describe("StockListQuerySchema", () => {
  it("accepts warehouse and location filters", () => {
    expect(StockListQuerySchema.parse({ warehouseId, locationId })).toEqual({
      warehouseId,
      locationId,
    });
    expect(StockListQuerySchema.parse({})).toEqual({});
  });

  it("rejects malformed ids", () => {
    expect(StockListQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
    expect(StockListQuerySchema.safeParse({ locationId: "nope" }).success).toBe(false);
  });
});
