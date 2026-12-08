import { describe, expect, it } from "vitest";
import {
  UpdateCarrierInput,
  UpdateCustomerInput,
  UpdateItemInput,
  UpdateWarehouseInput,
} from "./schemas.ts";

const updateSchemas = [
  UpdateCustomerInput,
  UpdateWarehouseInput,
  UpdateCarrierInput,
  UpdateItemInput,
];

describe("mdm update schemas", () => {
  it("accepts partial updates and explicit null clears", () => {
    expect(UpdateCustomerInput.parse({ name: "Acme", contactName: null, city: null })).toEqual({
      name: "Acme",
      contactName: null,
      city: null,
    });
    expect(UpdateWarehouseInput.parse({ address: null })).toEqual({ address: null });
    expect(UpdateCarrierInput.parse({ serviceLevel: "EXPRESS" })).toEqual({
      serviceLevel: "EXPRESS",
    });
    expect(UpdateItemInput.parse({ weightKg: 1.5, batchTracked: true })).toEqual({
      weightKg: 1.5,
      batchTracked: true,
    });
  });

  it("rejects an empty patch", () => {
    for (const schema of updateSchemas) {
      expect(schema.safeParse({}).success).toBe(false);
    }
  });

  it("rejects unknown fields", () => {
    for (const schema of updateSchemas) {
      expect(schema.safeParse({ active: false }).success).toBe(false);
    }
  });

  it("rejects invalid field values", () => {
    expect(UpdateCustomerInput.safeParse({ email: "not-an-email" }).success).toBe(false);
    expect(UpdateCustomerInput.safeParse({ name: "" }).success).toBe(false);
    expect(UpdateWarehouseInput.safeParse({ city: "" }).success).toBe(false);
    expect(UpdateCarrierInput.safeParse({ serviceLevel: "" }).success).toBe(false);
    expect(UpdateItemInput.safeParse({ weightKg: -1 }).success).toBe(false);
    expect(UpdateItemInput.safeParse({ volumeM3: -0.1 }).success).toBe(false);
  });
});
