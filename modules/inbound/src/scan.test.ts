import { describe, expect, it } from "vitest";
import { ScanQuerySchema } from "./scan.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";

describe("ScanQuerySchema", () => {
  it("accepts and trims a code with an optional warehouse", () => {
    expect(ScanQuerySchema.parse({ code: "  A-01  " })).toEqual({ code: "A-01" });
    expect(ScanQuerySchema.parse({ code: "A-01", warehouseId })).toEqual({
      code: "A-01",
      warehouseId,
    });
  });

  it("rejects empty/overlong codes and malformed warehouses", () => {
    expect(ScanQuerySchema.safeParse({ code: "   " }).success).toBe(false);
    expect(ScanQuerySchema.safeParse({ code: "C".repeat(121) }).success).toBe(false);
    expect(ScanQuerySchema.safeParse({ code: "A-01", warehouseId: "nope" }).success).toBe(false);
    expect(ScanQuerySchema.safeParse({}).success).toBe(false);
  });
});
