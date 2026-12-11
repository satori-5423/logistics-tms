import { describe, expect, it } from "vitest";
import {
  AsnStatusSchema,
  CreateAsnInputSchema,
  ListAsnsQuerySchema,
  ReceiveAsnInputSchema,
} from "./asns.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";
const itemId = "33333333-3333-4333-8333-333333333333";
const lineId = "44444444-4444-4444-8444-444444444444";

function createPayload(overrides: Record<string, unknown> = {}) {
  return {
    asnNo: "  ASN-2026-0001  ",
    warehouseId,
    supplierName: "  Aurora Supplier  ",
    expectedAt: "2026-12-15T09:00:00.000Z",
    lines: [{ itemId, quantity: 10, batch: "B1", expiryDate: "2027-01-31" }],
    ...overrides,
  };
}

describe("CreateAsnInputSchema", () => {
  it("accepts a valid ASN and trims text fields", () => {
    const parsed = CreateAsnInputSchema.parse(createPayload());
    expect(parsed).toMatchObject({
      asnNo: "ASN-2026-0001",
      warehouseId,
      supplierName: "Aurora Supplier",
      expectedAt: "2026-12-15T09:00:00.000Z",
    });
    expect(parsed.lines).toHaveLength(1);
  });

  it("rejects an empty line list", () => {
    expect(CreateAsnInputSchema.safeParse(createPayload({ lines: [] })).success).toBe(false);
  });

  it("rejects invalid line quantities", () => {
    for (const quantity of [0, -1, 1.5]) {
      expect(
        CreateAsnInputSchema.safeParse(createPayload({ lines: [{ itemId, quantity }] })).success,
      ).toBe(false);
    }
  });

  it("rejects malformed identifiers and timestamps", () => {
    expect(CreateAsnInputSchema.safeParse(createPayload({ warehouseId: "nope" })).success).toBe(false);
    expect(
      CreateAsnInputSchema.safeParse(createPayload({ lines: [{ itemId: "nope", quantity: 1 }] })).success,
    ).toBe(false);
    expect(CreateAsnInputSchema.safeParse(createPayload({ expectedAt: "15/12/2026" })).success).toBe(false);
    expect(CreateAsnInputSchema.safeParse(createPayload({ asnNo: "   " })).success).toBe(false);
  });

  it("rejects a malformed expiry date", () => {
    expect(
      CreateAsnInputSchema.safeParse(
        createPayload({ lines: [{ itemId, quantity: 1, expiryDate: "31/01/2027" }] }),
      ).success,
    ).toBe(false);
  });
});

describe("ReceiveAsnInputSchema", () => {
  it("accepts one or more positive line receipts", () => {
    const parsed = ReceiveAsnInputSchema.parse({ lines: [{ lineId, quantity: 3 }] });
    expect(parsed.lines[0]).toEqual({ lineId, quantity: 3 });
  });

  it("rejects an empty list and non-positive quantities", () => {
    expect(ReceiveAsnInputSchema.safeParse({ lines: [] }).success).toBe(false);
    expect(ReceiveAsnInputSchema.safeParse({ lines: [{ lineId, quantity: 0 }] }).success).toBe(false);
    expect(ReceiveAsnInputSchema.safeParse({ lines: [{ lineId: "nope", quantity: 1 }] }).success).toBe(false);
  });
});

describe("ListAsnsQuerySchema", () => {
  it("accepts an empty filter and known statuses", () => {
    expect(ListAsnsQuerySchema.parse({})).toEqual({});
    expect(ListAsnsQuerySchema.parse({ warehouseId, status: "PARTIAL" }).status).toBe("PARTIAL");
  });

  it("rejects an unknown status and malformed warehouse id", () => {
    expect(ListAsnsQuerySchema.safeParse({ status: "LOST" }).success).toBe(false);
    expect(ListAsnsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("AsnStatusSchema", () => {
  it("allows the four lifecycle states", () => {
    for (const status of ["EXPECTED", "PARTIAL", "RECEIVED", "CANCELLED"]) {
      expect(AsnStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(AsnStatusSchema.safeParse("DELIVERED").success).toBe(false);
  });
});
