import { describe, expect, it } from "vitest";
import { mapCarrier, mapCustomer, mapItem, mapWarehouse } from "./repository.ts";

describe("mdm row mapping", () => {
  it("maps nullable customer columns to null", () => {
    const customer = mapCustomer({
      id: "c1",
      code: "CUS-1",
      name: "Acme",
      contact_name: null,
      contact_phone: null,
      email: null,
      city: null,
      created_at: new Date("2026-01-02T03:04:05.000Z"),
    });
    expect(customer).toEqual({
      id: "c1",
      code: "CUS-1",
      name: "Acme",
      contactName: null,
      contactPhone: null,
      email: null,
      city: null,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps warehouse and carrier archive state", () => {
    expect(
      mapWarehouse({
        id: "w1",
        code: "WH-1",
        name: "Main",
        city: "Shanghai",
        address: "1 Road",
        active: false,
        created_at: "2026-01-02T03:04:05.000Z",
      }).active,
    ).toBe(false);
    expect(
      mapCarrier({
        id: "car1",
        code: "CAR-1",
        name: "Fast",
        service_level: "EXPRESS",
        active: false,
      }).active,
    ).toBe(false);
  });

  it("coerces numeric item columns", () => {
    expect(
      mapItem({
        id: "i1",
        sku: "SKU-1",
        name: "Box",
        unit: "PCS",
        weight_kg: "12.500",
        volume_m3: "0.2500",
        batch_tracked: true,
        expiry_tracked: false,
      }),
    ).toEqual({
      id: "i1",
      sku: "SKU-1",
      name: "Box",
      unit: "PCS",
      weightKg: 12.5,
      volumeM3: 0.25,
      batchTracked: true,
      expiryTracked: false,
    });
  });
});
