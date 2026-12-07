import { describe, expect, it } from "vitest";
import { WarehouseCapacityQuerySchema } from "./warehouse-capacity.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

describe("WarehouseCapacityQuerySchema", () => {
  it("accepts optional warehouse and zone filters and trims the zone", () => {
    expect(WarehouseCapacityQuerySchema.parse({})).toEqual({});
    expect(WarehouseCapacityQuerySchema.parse({ warehouseId, zone: "  COLD  " })).toEqual({
      warehouseId,
      zone: "COLD",
    });
  });

  it("rejects empty/overlong zones and malformed warehouses", () => {
    expect(WarehouseCapacityQuerySchema.safeParse({ zone: "   " }).success).toBe(false);
    expect(WarehouseCapacityQuerySchema.safeParse({ zone: "Z".repeat(65) }).success).toBe(false);
    expect(WarehouseCapacityQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});
