import { describe, expect, it } from "vitest";
import {
  CreateTransferInputSchema,
  ListTransfersQuerySchema,
  TransferStatusSchema,
} from "./transfers.ts";

const fromWarehouseId = "22222222-2222-4222-8222-222222222222";
const toWarehouseId = "33333333-3333-4333-8333-333333333333";
const itemId = "44444444-4444-4444-8444-444444444444";

function payload(overrides: Record<string, unknown> = {}) {
  return {
    reference: "  TRF-2026-0001  ",
    fromWarehouseId,
    toWarehouseId,
    lines: [{ itemId, quantity: 5, batch: "B1", expiryDate: "2027-01-31" }],
    ...overrides,
  };
}

describe("CreateTransferInputSchema", () => {
  it("accepts a valid transfer and trims the reference", () => {
    const parsed = CreateTransferInputSchema.parse(payload());
    expect(parsed).toMatchObject({
      reference: "TRF-2026-0001",
      fromWarehouseId,
      toWarehouseId,
    });
    expect(parsed.lines).toHaveLength(1);
  });

  it("rejects empty lines and non-positive quantities", () => {
    expect(CreateTransferInputSchema.safeParse(payload({ lines: [] })).success).toBe(false);
    for (const quantity of [0, -1, 1.5]) {
      expect(
        CreateTransferInputSchema.safeParse(payload({ lines: [{ itemId, quantity }] })).success,
      ).toBe(false);
    }
  });

  it("rejects malformed ids, dates and empty references", () => {
    expect(CreateTransferInputSchema.safeParse(payload({ fromWarehouseId: "nope" })).success).toBe(false);
    expect(CreateTransferInputSchema.safeParse(payload({ toWarehouseId: "nope" })).success).toBe(false);
    expect(CreateTransferInputSchema.safeParse(payload({ reference: "  " })).success).toBe(false);
    expect(
      CreateTransferInputSchema.safeParse(
        payload({ lines: [{ itemId, quantity: 1, expiryDate: "31/01/2027" }] }),
      ).success,
    ).toBe(false);
  });
});

describe("ListTransfersQuerySchema", () => {
  it("accepts an empty filter, status and warehouse", () => {
    expect(ListTransfersQuerySchema.parse({})).toEqual({});
    expect(ListTransfersQuerySchema.parse({ status: "IN_TRANSIT" }).status).toBe("IN_TRANSIT");
    expect(ListTransfersQuerySchema.parse({ warehouseId: fromWarehouseId }).warehouseId).toBe(
      fromWarehouseId,
    );
  });

  it("rejects unknown status and malformed warehouse", () => {
    expect(ListTransfersQuerySchema.safeParse({ status: "SHIPPED" }).success).toBe(false);
    expect(ListTransfersQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("TransferStatusSchema", () => {
  it("allows the transfer lifecycle", () => {
    for (const status of ["DRAFT", "IN_TRANSIT", "RECEIVED", "CANCELLED"]) {
      expect(TransferStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(TransferStatusSchema.safeParse("PARTIAL").success).toBe(false);
  });
});
