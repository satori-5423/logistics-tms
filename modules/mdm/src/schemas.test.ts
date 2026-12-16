import { describe, expect, it } from "vitest";
import {
  AddressListQuery,
  CarrierContractListQuery,
  CarrierQualificationListQuery,
  CarrierRateListQuery,
  ChangeRequestListQuery,
  CreateAddressInput,
  CreateCarrierContractInput,
  CreateCarrierQualificationInput,
  CreateCarrierRateInput,
  CreateChangeRequestInput,
  CreateCustomerContactInput,
  CreateDriverInput,
  CreateDriverScheduleInput,
  CreateHolidayInput,
  CreateItemAttachmentInput,
  CreateItemInput,
  CreateItemPackageInput,
  CreateServiceAreaInput,
  CreateVehicleTypeInput,
  CustomerAsOfQuery,
  MergeCustomerInput,
  UpdateAddressInput,
  UpdateCarrierInput,
  UpdateCarrierRateInput,
  UpdateCustomerContactInput,
  UpdateCustomerCreditLimitInput,
  UpdateCustomerInput,
  UpdateDriverInput,
  UpdateDriverScheduleInput,
  UpdateHolidayInput,
  UpdateItemInput,
  UpdateItemPackageInput,
  UpdateServiceAreaInput,
  UpdateVehicleTypeInput,
  UpdateWarehouseInput,
  RejectChangeRequestInput,
  DriverListQuery,
  DriverScheduleListQuery,
  HolidayListQuery,
  ServiceAreaListQuery,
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

  it("coerces list filters with shared page defaults", () => {
    expect(CarrierRateListQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(CarrierRateListQuery.parse({ active: "false", page: "2", pageSize: "50" })).toEqual({
      active: "false",
      page: 2,
      pageSize: 50,
    });
    expect(CarrierRateListQuery.parse({ q: "  lane  " })).toEqual({
      page: 1,
      pageSize: 20,
      q: "lane",
    });
    expect(CarrierRateListQuery.safeParse({ active: "all" }).success).toBe(false);
    expect(CarrierRateListQuery.safeParse({ page: "0" }).success).toBe(false);
    expect(CarrierRateListQuery.safeParse({ page: "1.5" }).success).toBe(false);
    expect(CarrierRateListQuery.safeParse({ pageSize: "0" }).success).toBe(false);
    expect(CarrierRateListQuery.safeParse({ pageSize: "201" }).success).toBe(false);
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

describe("driver schemas", () => {
  const baseDriver = {
    code: "DRV-001",
    name: "Li Wei",
    licenseNo: "DL-123456",
    licenseExpiresOn: "2026-12-31",
  };

  it("accepts driver creation, updates and expiry filters", () => {
    expect(CreateDriverInput.parse({ ...baseDriver, phone: "13800000000" })).toMatchObject({
      ...baseDriver,
      phone: "13800000000",
    });
    expect(UpdateDriverInput.parse({ phone: null, licenseExpiresOn: "2027-01-31" })).toEqual({
      phone: null,
      licenseExpiresOn: "2027-01-31",
    });
    expect(DriverListQuery.parse({ active: "true", expiringBefore: "2026-06-30" })).toEqual({
      active: "true",
      expiringBefore: "2026-06-30",
    });
  });

  it("rejects invalid driver payloads", () => {
    expect(CreateDriverInput.safeParse({ ...baseDriver, licenseExpiresOn: "2026-13-01" }).success).toBe(
      false,
    );
    expect(CreateDriverInput.safeParse({ ...baseDriver, code: " " }).success).toBe(false);
    expect(UpdateDriverInput.safeParse({}).success).toBe(false);
    expect(UpdateDriverInput.safeParse({ active: false }).success).toBe(false);
    expect(DriverListQuery.safeParse({ active: "all" }).success).toBe(false);
    expect(DriverListQuery.safeParse({ expiringBefore: "not-a-date" }).success).toBe(false);
  });
});

describe("item package schemas", () => {
  it("accepts create and partial update payloads", () => {
    expect(
      CreateItemPackageInput.parse({
        unit: "BOX",
        factor: 12,
        barcode: "6900000000000",
        isDefault: true,
      }),
    ).toEqual({ unit: "BOX", factor: 12, barcode: "6900000000000", isDefault: true });
    expect(UpdateItemPackageInput.parse({ factor: 24, isDefault: false })).toEqual({
      factor: 24,
      isDefault: false,
    });
  });

  it("rejects invalid item package payloads", () => {
    expect(CreateItemPackageInput.safeParse({ unit: "BOX", factor: 0 }).success).toBe(false);
    expect(CreateItemPackageInput.safeParse({ unit: "BOX", factor: -1 }).success).toBe(false);
    expect(CreateItemPackageInput.safeParse({ unit: " ", factor: 1 }).success).toBe(false);
    expect(UpdateItemPackageInput.safeParse({}).success).toBe(false);
    expect(UpdateItemPackageInput.safeParse({ itemId: "x" }).success).toBe(false);
  });
});

describe("carrier qualification schemas", () => {
  const carrierId = "11111111-1111-4111-8111-111111111111";

  it("accepts qualification creation and filters", () => {
    expect(
      CreateCarrierQualificationInput.parse({
        carrierId,
        type: "INSURANCE",
        referenceNo: "POL-2026-001",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
        notes: "cargo insurance",
      }),
    ).toEqual({
      carrierId,
      type: "INSURANCE",
      referenceNo: "POL-2026-001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      notes: "cargo insurance",
    });
    expect(CarrierQualificationListQuery.parse({ active: "true", carrierId })).toEqual({
      active: "true",
      carrierId,
    });
  });

  it("rejects invalid qualification payloads", () => {
    expect(
      CreateCarrierQualificationInput.safeParse({
        carrierId,
        type: "PERMIT",
        referenceNo: "REF-1",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      }).success,
    ).toBe(false);
    expect(
      CreateCarrierQualificationInput.safeParse({
        carrierId,
        type: "LICENSE",
        referenceNo: " ",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      }).success,
    ).toBe(false);
    expect(
      CreateCarrierQualificationInput.safeParse({
        carrierId,
        type: "LICENSE",
        referenceNo: "REF-1",
        validFrom: "2026-13-01",
        validTo: "2026-12-31",
      }).success,
    ).toBe(false);
    expect(CarrierQualificationListQuery.safeParse({ active: "all" }).success).toBe(false);
  });
});

describe("customer contact schemas", () => {
  it("accepts create and partial update payloads", () => {
    expect(
      CreateCustomerContactInput.parse({
        name: "Wang Fang",
        email: "wang@example.com",
        phone: "13800000000",
        title: "Buyer",
        isPrimary: true,
      }),
    ).toEqual({
      name: "Wang Fang",
      email: "wang@example.com",
      phone: "13800000000",
      title: "Buyer",
      isPrimary: true,
    });
    expect(UpdateCustomerContactInput.parse({ email: null, isPrimary: false })).toEqual({
      email: null,
      isPrimary: false,
    });
  });

  it("rejects invalid customer contact payloads", () => {
    expect(CreateCustomerContactInput.safeParse({ name: "Wang", email: "bad" }).success).toBe(false);
    expect(CreateCustomerContactInput.safeParse({ name: " " }).success).toBe(false);
    expect(UpdateCustomerContactInput.safeParse({}).success).toBe(false);
    expect(UpdateCustomerContactInput.safeParse({ customerId: "x" }).success).toBe(false);
  });
});

describe("service area schemas", () => {
  it("accepts create and partial update payloads", () => {
    expect(
      CreateServiceAreaInput.parse({
        city: "Shanghai",
        region: "Pudong",
        radiusKm: 15.5,
      }),
    ).toEqual({ city: "Shanghai", region: "Pudong", radiusKm: 15.5 });
    expect(UpdateServiceAreaInput.parse({ radiusKm: 20, active: false })).toEqual({
      radiusKm: 20,
      active: false,
    });
    expect(ServiceAreaListQuery.parse({ active: "true" })).toEqual({ active: "true" });
  });

  it("rejects invalid service area payloads", () => {
    expect(
      CreateServiceAreaInput.safeParse({ city: "Shanghai", region: "Pudong", radiusKm: 0 }).success,
    ).toBe(false);
    expect(
      CreateServiceAreaInput.safeParse({ city: " ", region: "Pudong", radiusKm: 1 }).success,
    ).toBe(false);
    expect(UpdateServiceAreaInput.safeParse({}).success).toBe(false);
    expect(UpdateServiceAreaInput.safeParse({ carrierId: "x" }).success).toBe(false);
    expect(ServiceAreaListQuery.safeParse({ active: "all" }).success).toBe(false);
  });
});

describe("holiday schemas", () => {
  it("accepts create, partial update and filters", () => {
    expect(
      CreateHolidayInput.parse({ region: "CN", date: "2026-10-01", name: "National Day" }),
    ).toEqual({ region: "CN", date: "2026-10-01", name: "National Day" });
    expect(UpdateHolidayInput.parse({ name: "National Day Holiday" })).toEqual({
      name: "National Day Holiday",
    });
    expect(HolidayListQuery.parse({ region: "CN", from: "2026-01-01", to: "2026-12-31" })).toEqual({
      region: "CN",
      from: "2026-01-01",
      to: "2026-12-31",
    });
  });

  it("rejects invalid holiday payloads", () => {
    expect(CreateHolidayInput.safeParse({ region: " ", date: "2026-01-01", name: "X" }).success).toBe(
      false,
    );
    expect(CreateHolidayInput.safeParse({ region: "CN", date: "2026-13-01", name: "X" }).success).toBe(
      false,
    );
    expect(UpdateHolidayInput.safeParse({}).success).toBe(false);
    expect(UpdateHolidayInput.safeParse({ id: "x" }).success).toBe(false);
    expect(HolidayListQuery.safeParse({ from: "not-a-date" }).success).toBe(false);
  });
});

describe("item attachment schemas", () => {
  const fileId = "11111111-1111-4111-8111-111111111111";

  it("accepts attachment creation with optional kind", () => {
    expect(CreateItemAttachmentInput.parse({ fileId, kind: "IMAGE" })).toEqual({
      fileId,
      kind: "IMAGE",
    });
    expect(CreateItemAttachmentInput.parse({ fileId })).toEqual({ fileId });
  });

  it("rejects invalid attachment payloads", () => {
    expect(CreateItemAttachmentInput.safeParse({ fileId: "not-a-uuid" }).success).toBe(false);
    expect(CreateItemAttachmentInput.safeParse({ fileId, kind: "VIDEO" }).success).toBe(false);
    expect(CreateItemAttachmentInput.safeParse({ fileId, itemId: fileId }).success).toBe(false);
  });
});

describe("customer credit limit schemas", () => {
  it("accepts setting, clearing and currency updates", () => {
    expect(UpdateCustomerCreditLimitInput.parse({ creditLimit: 500000, currency: "USD" })).toEqual({
      creditLimit: 500000,
      currency: "USD",
    });
    expect(UpdateCustomerCreditLimitInput.parse({ creditLimit: null })).toEqual({
      creditLimit: null,
    });
    expect(UpdateCustomerCreditLimitInput.parse({ creditLimit: 0, currency: "CNY" })).toEqual({
      creditLimit: 0,
      currency: "CNY",
    });
  });

  it("rejects invalid credit limit payloads", () => {
    expect(UpdateCustomerCreditLimitInput.safeParse({ creditLimit: -1 }).success).toBe(false);
    expect(UpdateCustomerCreditLimitInput.safeParse({ creditLimit: 1.5 }).success).toBe(false);
    expect(
      UpdateCustomerCreditLimitInput.safeParse({ creditLimit: 100, currency: "usd" }).success,
    ).toBe(false);
    expect(
      UpdateCustomerCreditLimitInput.safeParse({ creditLimit: 100, currency: "US" }).success,
    ).toBe(false);
    expect(UpdateCustomerCreditLimitInput.safeParse({}).success).toBe(false);
    expect(
      UpdateCustomerCreditLimitInput.safeParse({ creditLimit: 100, active: true }).success,
    ).toBe(false);
  });
});

describe("change request schemas", () => {
  const entityId = "11111111-1111-4111-8111-111111111111";

  it("accepts whitelisted changes for each entity type", () => {
    expect(
      CreateChangeRequestInput.parse({
        entityType: "customer",
        entityId,
        changes: { name: "New", contactName: null, email: "a@b.com", city: "Suzhou" },
      }),
    ).toMatchObject({ entityType: "customer", entityId });
    expect(
      CreateChangeRequestInput.parse({
        entityType: "item",
        entityId,
        changes: { name: "Box", weightKg: 2, batchTracked: true },
      }),
    ).toMatchObject({ entityType: "item", entityId });
    expect(
      CreateChangeRequestInput.parse({
        entityType: "carrier",
        entityId,
        changes: { serviceLevel: "EXPRESS" },
      }),
    ).toMatchObject({ entityType: "carrier", entityId });
  });

  it("rejects empty, non-whitelisted and invalid changes", () => {
    expect(
      CreateChangeRequestInput.safeParse({ entityType: "customer", entityId, changes: {} }).success,
    ).toBe(false);
    expect(
      CreateChangeRequestInput.safeParse({
        entityType: "customer",
        entityId,
        changes: { code: "CUS-2" },
      }).success,
    ).toBe(false);
    expect(
      CreateChangeRequestInput.safeParse({
        entityType: "item",
        entityId,
        changes: { sku: "SKU-2" },
      }).success,
    ).toBe(false);
    expect(
      CreateChangeRequestInput.safeParse({
        entityType: "carrier",
        entityId,
        changes: { code: "CAR-2" },
      }).success,
    ).toBe(false);
    expect(
      CreateChangeRequestInput.safeParse({
        entityType: "customer",
        entityId,
        changes: { email: "not-an-email" },
      }).success,
    ).toBe(false);
    expect(
      CreateChangeRequestInput.safeParse({
        entityType: "warehouse",
        entityId,
        changes: { name: "x" },
      }).success,
    ).toBe(false);
    expect(
      CreateChangeRequestInput.safeParse({
        entityType: "customer",
        entityId: "not-a-uuid",
        changes: { name: "x" },
      }).success,
    ).toBe(false);
  });

  it("validates reject notes and list status filters", () => {
    expect(RejectChangeRequestInput.parse({ note: "  no  " })).toEqual({ note: "no" });
    expect(RejectChangeRequestInput.parse({})).toEqual({});
    expect(RejectChangeRequestInput.safeParse({ note: "x".repeat(2001) }).success).toBe(false);
    expect(RejectChangeRequestInput.safeParse({ extra: true }).success).toBe(false);
    expect(ChangeRequestListQuery.parse({ status: "PENDING" })).toEqual({ status: "PENDING" });
    expect(ChangeRequestListQuery.safeParse({ status: "DONE" }).success).toBe(false);
  });
});

describe("driver schedule schemas", () => {
  const driverId = "11111111-1111-4111-8111-111111111111";
  const base = {
    driverId,
    startsAt: "2026-06-01T09:00:00.000Z",
    endsAt: "2026-06-01T10:00:00.000Z",
  };

  it("accepts create, update and filter payloads", () => {
    expect(CreateDriverScheduleInput.parse({ ...base, note: "Morning" })).toMatchObject({
      ...base,
      note: "Morning",
    });
    expect(UpdateDriverScheduleInput.parse({ note: null, endsAt: "2026-06-01T11:00:00Z" })).toEqual({
      note: null,
      endsAt: "2026-06-01T11:00:00Z",
    });
    expect(
      DriverScheduleListQuery.parse({
        driverId,
        from: "2026-06-01T00:00:00Z",
        to: "2026-06-02T00:00:00Z",
      }),
    ).toMatchObject({ driverId });
  });

  it("rejects invalid time windows and payloads", () => {
    expect(
      CreateDriverScheduleInput.safeParse({
        ...base,
        endsAt: base.startsAt,
      }).success,
    ).toBe(false);
    expect(
      CreateDriverScheduleInput.safeParse({
        ...base,
        endsAt: "2026-06-01T08:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      CreateDriverScheduleInput.safeParse({
        ...base,
        startsAt: "not-a-timestamp",
      }).success,
    ).toBe(false);
    expect(
      CreateDriverScheduleInput.safeParse({
        ...base,
        note: "x".repeat(201),
      }).success,
    ).toBe(false);
    expect(
      CreateDriverScheduleInput.safeParse({
        ...base,
        driverId: "not-a-uuid",
      }).success,
    ).toBe(false);
    expect(UpdateDriverScheduleInput.safeParse({}).success).toBe(false);
    expect(UpdateDriverScheduleInput.safeParse({ driverId }).success).toBe(false);
    expect(DriverScheduleListQuery.safeParse({ from: "bad" }).success).toBe(false);
  });
});

describe("customer as-of query", () => {
  it("accepts optional real calendar dates", () => {
    expect(CustomerAsOfQuery.parse({})).toEqual({});
    expect(CustomerAsOfQuery.parse({ asOf: "2026-06-15" })).toEqual({ asOf: "2026-06-15" });
  });

  it("rejects malformed dates", () => {
    expect(CustomerAsOfQuery.safeParse({ asOf: "2026-13-01" }).success).toBe(false);
    expect(CustomerAsOfQuery.safeParse({ asOf: "2026-02-30" }).success).toBe(false);
    expect(CustomerAsOfQuery.safeParse({ asOf: "2026-6-1" }).success).toBe(false);
  });
});

describe("customer merge schema", () => {
  it("accepts a strict target id body", () => {
    const targetCustomerId = "11111111-1111-4111-8111-111111111111";
    expect(MergeCustomerInput.parse({ targetCustomerId })).toEqual({ targetCustomerId });
    expect(MergeCustomerInput.safeParse({ targetCustomerId, extra: true }).success).toBe(false);
    expect(MergeCustomerInput.safeParse({ targetCustomerId: "not-a-uuid" }).success).toBe(false);
  });
});

describe("dangerous goods item schemas", () => {
  const baseItem = {
    sku: "SKU-DG",
    name: "Chemical",
  };

  it("accepts dangerous item creation with classification and UN number", () => {
    const parsed = CreateItemInput.parse({
      ...baseItem,
      dangerousGoods: true,
      hazardClass: " 3 ",
      unNumber: "UN1234",
    });
    expect(parsed).toMatchObject({
      dangerousGoods: true,
      hazardClass: "3",
      unNumber: "UN1234",
    });
    expect(
      CreateItemInput.parse({ ...baseItem, dangerousGoods: false, hazardClass: null, unNumber: null }),
    ).toMatchObject({ dangerousGoods: false, hazardClass: null, unNumber: null });
    expect(
      UpdateItemInput.parse({ dangerousGoods: false, hazardClass: null, unNumber: null }),
    ).toEqual({ dangerousGoods: false, hazardClass: null, unNumber: null });
  });

  it("rejects incomplete or malformed dangerous goods fields", () => {
    expect(
      CreateItemInput.safeParse({ ...baseItem, dangerousGoods: true }).success,
    ).toBe(false);
    expect(
      CreateItemInput.safeParse({
        ...baseItem,
        dangerousGoods: true,
        hazardClass: "3",
      }).success,
    ).toBe(false);
    expect(
      CreateItemInput.safeParse({
        ...baseItem,
        dangerousGoods: true,
        hazardClass: "3",
        unNumber: "1234",
      }).success,
    ).toBe(false);
    expect(
      CreateItemInput.safeParse({
        ...baseItem,
        dangerousGoods: true,
        hazardClass: "3",
        unNumber: "UN12345",
      }).success,
    ).toBe(false);
    expect(
      CreateItemInput.safeParse({
        ...baseItem,
        dangerousGoods: true,
        hazardClass: "x".repeat(21),
        unNumber: "UN1234",
      }).success,
    ).toBe(false);
    expect(
      UpdateItemInput.safeParse({ hazardClass: "   " }).success,
    ).toBe(false);
    expect(
      UpdateItemInput.safeParse({ unNumber: "un1234" }).success,
    ).toBe(false);
  });

  it("accepts HAZMAT carrier qualifications", () => {
    expect(
      CreateCarrierQualificationInput.parse({
        carrierId: "11111111-1111-4111-8111-111111111111",
        type: "HAZMAT",
        referenceNo: "HAZ-2026-001",
        validFrom: "2026-01-01",
        validTo: "2026-12-31",
      }),
    ).toMatchObject({ type: "HAZMAT" });
  });
});
