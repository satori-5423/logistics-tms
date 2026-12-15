import { describe, expect, it } from "vitest";
import {
  mapAddress,
  mapCarrier,
  mapCarrierContract,
  mapCarrierQualification,
  mapCarrierRate,
  mapChangeRequest,
  mapCustomer,
  mapCustomerContact,
  mapCustomerCreditLimit,
  mapCustomerVersion,
  mapDriver,
  mapDriverSchedule,
  mapHoliday,
  mapItem,
  mapItemAttachment,
  mapItemPackage,
  mapItemVersion,
  mapServiceArea,
  mapVehicleType,
  mapWarehouse,
  mapWarehouseVersion,
} from "./repository.ts";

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

  it("maps carrier rate rows including dates and money", () => {
    expect(
      mapCarrierRate({
        id: "r1",
        carrier_id: "car1",
        carrier_name: "Fast",
        origin_city: "Shanghai",
        destination_city: "Beijing",
        service_level: "EXPRESS",
        transit_days: 2,
        amount: 15000,
        currency: "CNY",
        valid_from: "2026-01-01",
        valid_to: null,
        active: true,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "r1",
      carrierId: "car1",
      carrierName: "Fast",
      originCity: "Shanghai",
      destinationCity: "Beijing",
      serviceLevel: "EXPRESS",
      transitDays: 2,
      amount: { amount: 15000, currency: "CNY" },
      validFrom: "2026-01-01",
      validTo: null,
      active: true,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps carrier contract rows including archive state", () => {
    expect(
      mapCarrierContract({
        id: "ct1",
        carrier_id: "car1",
        carrier_name: "Fast",
        contract_no: "CT-2026-001",
        valid_from: "2026-01-01",
        valid_to: "2026-12-31",
        notes: null,
        archived_at: null,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "ct1",
      carrierId: "car1",
      carrierName: "Fast",
      contractNo: "CT-2026-001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      notes: null,
      archivedAt: null,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps address rows including coordinates", () => {
    expect(
      mapAddress({
        id: "a1",
        owner_type: "customer",
        owner_id: "c1",
        label: "HQ",
        line1: "1 Road",
        line2: null,
        city: "Shanghai",
        postal_code: null,
        country: "CN",
        latitude: "31.230400",
        longitude: "121.473700",
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "a1",
      ownerType: "customer",
      ownerId: "c1",
      label: "HQ",
      line1: "1 Road",
      line2: null,
      city: "Shanghai",
      postalCode: null,
      country: "CN",
      latitude: 31.2304,
      longitude: 121.4737,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps vehicle type rows including capacities", () => {
    expect(
      mapVehicleType({
        id: "vt1",
        code: "VAN",
        name: "Van",
        max_weight_kg: "1500.000",
        max_volume_m3: "8.5000",
        active: true,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "vt1",
      code: "VAN",
      name: "Van",
      maxWeightKg: 1500,
      maxVolumeM3: 8.5,
      active: true,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps driver rows including expiry dates", () => {
    expect(
      mapDriver({
        id: "d1",
        code: "DRV-001",
        name: "Li Wei",
        phone: null,
        license_no: "DL-123456",
        license_expires_on: "2026-12-31",
        active: true,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "d1",
      code: "DRV-001",
      name: "Li Wei",
      phone: null,
      licenseNo: "DL-123456",
      licenseExpiresOn: "2026-12-31",
      active: true,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps item package rows including factor and default flag", () => {
    expect(
      mapItemPackage({
        id: "p1",
        item_id: "i1",
        unit: "BOX",
        factor: "12.000",
        barcode: null,
        is_default: true,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "p1",
      itemId: "i1",
      unit: "BOX",
      factor: 12,
      barcode: null,
      isDefault: true,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps carrier qualification rows including archive state", () => {
    expect(
      mapCarrierQualification({
        id: "q1",
        carrier_id: "car1",
        carrier_name: "Fast",
        type: "INSURANCE",
        reference_no: "POL-2026-001",
        valid_from: "2026-01-01",
        valid_to: "2026-12-31",
        notes: null,
        archived_at: null,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "q1",
      carrierId: "car1",
      carrierName: "Fast",
      type: "INSURANCE",
      referenceNo: "POL-2026-001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      notes: null,
      archivedAt: null,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps customer contact rows including primary flag", () => {
    expect(
      mapCustomerContact({
        id: "cc1",
        customer_id: "c1",
        name: "Wang Fang",
        email: "wang@example.com",
        phone: null,
        title: "Buyer",
        is_primary: true,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "cc1",
      customerId: "c1",
      name: "Wang Fang",
      email: "wang@example.com",
      phone: null,
      title: "Buyer",
      isPrimary: true,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps service area rows including radius", () => {
    expect(
      mapServiceArea({
        id: "sa1",
        carrier_id: "car1",
        city: "Shanghai",
        region: "Pudong",
        radius_km: "15.50",
        active: true,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "sa1",
      carrierId: "car1",
      city: "Shanghai",
      region: "Pudong",
      radiusKm: 15.5,
      active: true,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps holiday rows including date", () => {
    expect(
      mapHoliday({
        id: "h1",
        region: "CN",
        date: "2026-10-01",
        name: "National Day",
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "h1",
      region: "CN",
      date: "2026-10-01",
      name: "National Day",
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps item attachment rows", () => {
    expect(
      mapItemAttachment({
        id: "att1",
        item_id: "i1",
        file_id: "f1",
        kind: "IMAGE",
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "att1",
      itemId: "i1",
      fileId: "f1",
      kind: "IMAGE",
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps customer credit limits from bigint strings", () => {
    expect(
      mapCustomerCreditLimit({ credit_limit: "500000", credit_currency: "USD" }),
    ).toEqual({ creditLimit: 500000, currency: "USD" });
    expect(mapCustomerCreditLimit({ credit_limit: null, credit_currency: "CNY" })).toEqual({
      creditLimit: null,
      currency: "CNY",
    });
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
        dangerous_goods: false,
        hazard_class: null,
        un_number: null,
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
      dangerousGoods: false,
      hazardClass: null,
      unNumber: null,
    });
  });

  it("maps change request rows including JSON changes and review fields", () => {
    expect(
      mapChangeRequest({
        id: "cr1",
        entity_type: "customer",
        entity_id: "c1",
        changes: { name: "New" },
        status: "APPROVED",
        proposed_by: "u1",
        reviewed_by: "u2",
        review_note: null,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
        reviewed_at: new Date("2026-01-03T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "cr1",
      entityType: "customer",
      entityId: "c1",
      changes: { name: "New" },
      status: "APPROVED",
      proposedBy: "u1",
      reviewedBy: "u2",
      reviewNote: null,
      createdAt: "2026-01-02T03:04:05.000Z",
      reviewedAt: "2026-01-03T03:04:05.000Z",
    });
  });

  it("maps driver schedule rows including timestamps and note", () => {
    expect(
      mapDriverSchedule({
        id: "ds1",
        driver_id: "d1",
        starts_at: new Date("2026-06-01T09:00:00.000Z"),
        ends_at: new Date("2026-06-01T10:00:00.000Z"),
        note: "Morning",
        created_by: "u1",
        created_at: new Date("2026-05-01T03:04:05.000Z"),
        updated_at: new Date("2026-05-01T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "ds1",
      driverId: "d1",
      startsAt: "2026-06-01T09:00:00.000Z",
      endsAt: "2026-06-01T10:00:00.000Z",
      note: "Morning",
      createdBy: "u1",
      createdAt: "2026-05-01T03:04:05.000Z",
      updatedAt: "2026-05-01T03:04:05.000Z",
    });
  });

  it("maps customer version rows to the Customer shape", () => {
    expect(
      mapCustomerVersion({
        id: "ver1",
        customer_id: "c1",
        code: "CUS-1",
        name: "Old Name",
        contact_name: null,
        contact_phone: "+86",
        email: "old@example.com",
        city: "Shanghai",
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "c1",
      code: "CUS-1",
      name: "Old Name",
      contactName: null,
      contactPhone: "+86",
      email: "old@example.com",
      city: "Shanghai",
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });

  it("maps item version rows with dangerous goods snapshots", () => {
    expect(
      mapItemVersion({
        id: "ver1",
        item_id: "i1",
        sku: "SKU-OLD",
        name: "Old Chemical",
        unit: "BOX",
        weight_kg: "12.500",
        volume_m3: "0.2500",
        batch_tracked: true,
        expiry_tracked: false,
        dangerous_goods: true,
        hazard_class: "3",
        un_number: "UN1234",
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "i1",
      sku: "SKU-OLD",
      name: "Old Chemical",
      unit: "BOX",
      weightKg: 12.5,
      volumeM3: 0.25,
      batchTracked: true,
      expiryTracked: false,
      dangerousGoods: true,
      hazardClass: "3",
      unNumber: "UN1234",
    });
  });

  it("maps warehouse version rows to the Warehouse shape", () => {
    expect(
      mapWarehouseVersion({
        id: "ver1",
        warehouse_id: "w1",
        code: "WH-1",
        name: "Old Warehouse",
        city: "Shanghai",
        address: null,
        active: false,
        created_at: new Date("2026-01-02T03:04:05.000Z"),
      }),
    ).toEqual({
      id: "w1",
      code: "WH-1",
      name: "Old Warehouse",
      city: "Shanghai",
      address: null,
      active: false,
      createdAt: "2026-01-02T03:04:05.000Z",
    });
  });
});
