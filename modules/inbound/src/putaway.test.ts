import { describe, expect, it } from "vitest";
import {
  DeleteItemZoneQuerySchema,
  ListItemZonesQuerySchema,
  PutawaySuggestionsQuerySchema,
  PutItemZoneInputSchema,
} from "./putaway.ts";

const itemId = "22222222-2222-4222-8222-222222222222";
const warehouseId = "33333333-3333-4333-8333-333333333333";

describe("PutItemZoneInputSchema", () => {
  it("accepts and trims a zone", () => {
    expect(PutItemZoneInputSchema.parse({ itemId, zone: "  COLD  " })).toEqual({
      itemId,
      zone: "COLD",
    });
  });

  it("rejects empty zones and malformed item ids", () => {
    expect(PutItemZoneInputSchema.safeParse({ itemId, zone: " " }).success).toBe(false);
    expect(PutItemZoneInputSchema.safeParse({ itemId: "nope", zone: "COLD" }).success).toBe(false);
  });
});

describe("ListItemZonesQuerySchema / DeleteItemZoneQuerySchema", () => {
  it("accepts optional and required item filters", () => {
    expect(ListItemZonesQuerySchema.parse({})).toEqual({});
    expect(ListItemZonesQuerySchema.parse({ itemId })).toEqual({ itemId });
    expect(DeleteItemZoneQuerySchema.parse({ itemId })).toEqual({ itemId });
  });

  it("rejects malformed ids", () => {
    expect(ListItemZonesQuerySchema.safeParse({ itemId: "nope" }).success).toBe(false);
    expect(DeleteItemZoneQuerySchema.safeParse({}).success).toBe(false);
    expect(DeleteItemZoneQuerySchema.safeParse({ itemId: "nope" }).success).toBe(false);
  });
});

describe("PutawaySuggestionsQuerySchema", () => {
  it("accepts required warehouse, item and positive quantity", () => {
    expect(
      PutawaySuggestionsQuerySchema.parse({ warehouseId, itemId, quantity: "5" }),
    ).toEqual({ warehouseId, itemId, quantity: "5" });
  });

  it("rejects missing fields, zero/non-numeric quantities and malformed ids", () => {
    expect(PutawaySuggestionsQuerySchema.safeParse({ warehouseId, itemId }).success).toBe(false);
    expect(
      PutawaySuggestionsQuerySchema.safeParse({ warehouseId, itemId, quantity: "0" }).success,
    ).toBe(false);
    expect(
      PutawaySuggestionsQuerySchema.safeParse({ warehouseId, itemId, quantity: "abc" }).success,
    ).toBe(false);
    expect(
      PutawaySuggestionsQuerySchema.safeParse({ warehouseId: "nope", itemId, quantity: "1" }).success,
    ).toBe(false);
  });
});
