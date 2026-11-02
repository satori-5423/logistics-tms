import { describe, expect, it } from "vitest";
import {
  AddressListQuery,
  CarrierContractListQuery,
  CarrierRateListQuery,
  CreateAddressInput,
  CreateCarrierContractInput,
  CreateCarrierRateInput,
  CreateVehicleTypeInput,
  UpdateAddressInput,
  UpdateCarrierInput,
  UpdateCarrierRateInput,
  UpdateCustomerInput,
  UpdateItemInput,
  UpdateVehicleTypeInput,
  UpdateWarehouseInput,
  VehicleTypeListQuery,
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

describe("carrier rate schemas", () => {
  const carrierId = "11111111-1111-4111-8111-111111111111";

  it("accepts create and partial update payloads", () => {
    const created = CreateCarrierRateInput.parse({
      carrierId,
      originCity: "Shanghai",
      destinationCity: "Beijing",
      amount: { amount: 12000, currency: "CNY" },
    });
    expect(created).toMatchObject({ carrierId, amount: { amount: 12000 } });
    expect(created.serviceLevel).toBeUndefined();
    expect(
      UpdateCarrierRateInput.parse({ serviceLevel: "EXPRESS", validFrom: null }),
    ).toEqual({ serviceLevel: "EXPRESS", validFrom: null });
  });

  it("rejects malformed create and update payloads", () => {
    expect(
      CreateCarrierRateInput.safeParse({
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 1.5, currency: "CNY" },
      }).success,
    ).toBe(false);
    expect(
      CreateCarrierRateInput.safeParse({
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: 100, currency: "CN" },
      }).success,
    ).toBe(false);
    expect(
      CreateCarrierRateInput.safeParse({
        carrierId,
        originCity: "Shanghai",
        destinationCity: "Beijing",
        amount: { amount: -100, currency: "CNY" },
      }).success,
    ).toBe(false);
    expect(UpdateCarrierRateInput.safeParse({}).success).toBe(false);
    expect(UpdateCarrierRateInput.safeParse({ active: false }).success).toBe(false);
    expect(UpdateCarrierRateInput.safeParse({ transitDays: 0 }).success).toBe(false);
  });

  it("coerces list filters", () => {
    expect(CarrierRateListQuery.parse({})).toEqual({});
    expect(CarrierRateListQuery.parse({ active: "false", page: "2", pageSize: "50" })).toEqual({
      active: "false",
      page: 2,
      pageSize: 50,
    });
    expect(CarrierRateListQuery.safeParse({ active: "all" }).success).toBe(false);
  });
});

describe("carrier contract schemas", () => {
  const carrierId = "11111111-1111-4111-8111-111111111111";

  it("accepts contract creation and list filters", () => {
    expect(
      CreateCarrierContractInput.parse({
        carrierId,
        contractNo: "CT-2026-001",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
        notes: "annual",
      }),
    ).toEqual({
      carrierId,
      contractNo: "CT-2026-001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      notes: "annual",
    });
    expect(CarrierContractListQuery.parse({ active: "false" })).toEqual({ active: "false" });
  });

  it("rejects malformed contract payloads", () => {
    expect(
      CreateCarrierContractInput.safeParse({
        carrierId,
        contractNo: " ",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      }).success,
    ).toBe(false);
    expect(
      CreateCarrierContractInput.safeParse({
        carrierId,
        contractNo: "CT-1",
        validFrom: "2026-13-01",
        validTo: "2026-12-31",
      }).success,
    ).toBe(false);
    expect(
      CreateCarrierContractInput.safeParse({
        carrierId,
        contractNo: "CT-1",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
        archivedAt: null,
      }).success,
    ).toBe(false);
    expect(CarrierContractListQuery.safeParse({ active: "all" }).success).toBe(false);
  });
});

describe("address schemas", () => {
  const ownerId = "11111111-1111-4111-8111-111111111111";
  const baseAddress = {
    ownerType: "customer" as const,
    ownerId,
    label: "HQ",
    line1: "1 Road",
    city: "Shanghai",
    country: "CN",
  };

  it("accepts address creation and partial updates", () => {
    expect(
      CreateAddressInput.parse({
        ...baseAddress,
        latitude: 31.2304,
        longitude: 121.4737,
      }),
    ).toMatchObject({ ...baseAddress, latitude: 31.2304, longitude: 121.4737 });
    expect(UpdateAddressInput.parse({ line2: null, latitude: null })).toEqual({
      line2: null,
      latitude: null,
    });
    expect(AddressListQuery.parse({ ownerType: "warehouse", ownerId })).toEqual({
      ownerType: "warehouse",
      ownerId,
    });
  });

  it("rejects invalid address payloads", () => {
    expect(
      CreateAddressInput.safeParse({ ...baseAddress, ownerType: "carrier" }).success,
    ).toBe(false);
    expect(CreateAddressInput.safeParse({ ...baseAddress, latitude: 91 }).success).toBe(false);
    expect(CreateAddressInput.safeParse({ ...baseAddress, longitude: -181 }).success).toBe(false);
    expect(UpdateAddressInput.safeParse({}).success).toBe(false);
    expect(UpdateAddressInput.safeParse({ ownerType: "customer" }).success).toBe(false);
    expect(AddressListQuery.safeParse({ ownerType: "carrier" }).success).toBe(false);
  });
});

describe("vehicle type schemas", () => {
  it("accepts create and partial update payloads", () => {
    expect(
      CreateVehicleTypeInput.parse({
        code: "VAN",
        name: "Van",
        maxWeightKg: 1500,
        maxVolumeM3: 8.5,
      }),
    ).toEqual({ code: "VAN", name: "Van", maxWeightKg: 1500, maxVolumeM3: 8.5 });
    expect(UpdateVehicleTypeInput.parse({ name: "Box truck" })).toEqual({ name: "Box truck" });
    expect(VehicleTypeListQuery.parse({ active: "false" })).toEqual({ active: "false" });
  });

  it("rejects invalid vehicle type payloads", () => {
    expect(
      CreateVehicleTypeInput.safeParse({
        code: "VAN",
        name: "Van",
        maxWeightKg: 0,
        maxVolumeM3: 8.5,
      }).success,
    ).toBe(false);
    expect(
      CreateVehicleTypeInput.safeParse({
        code: "VAN",
        name: "Van",
        maxWeightKg: 1500,
        maxVolumeM3: -1,
      }).success,
    ).toBe(false);
    expect(UpdateVehicleTypeInput.safeParse({}).success).toBe(false);
    expect(UpdateVehicleTypeInput.safeParse({ active: false }).success).toBe(false);
    expect(VehicleTypeListQuery.safeParse({ active: "all" }).success).toBe(false);
  });
});
