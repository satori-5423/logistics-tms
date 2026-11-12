import { describe, expect, it } from "vitest";
import {
  CreateReturnInputSchema,
  DisposeReturnInputSchema,
  ListReturnsQuerySchema,
  ReturnDispositionSchema,
  ReturnStatusSchema,
} from "./returns.ts";

const warehouseId = "22222222-2222-4222-8222-222222222222";
const itemId = "33333333-3333-4333-8333-333333333333";
const customerId = "44444444-4444-4444-8444-444444444444";
const lineId = "55555555-5555-4555-8555-555555555555";

function createPayload(overrides: Record<string, unknown> = {}) {
  return {
    returnNo: "  RET-2026-0001  ",
    warehouseId,
    lines: [{ itemId, quantity: 2, batch: "B1", expiryDate: "2027-01-31" }],
    ...overrides,
  };
}

describe("CreateReturnInputSchema", () => {
  it("accepts a valid return and trims text fields", () => {
    const parsed = CreateReturnInputSchema.parse(
      createPayload({ customerId, originalOrderNo: "  ORD-2026-000001  " }),
    );
    expect(parsed).toMatchObject({
      returnNo: "RET-2026-0001",
      customerId,
      originalOrderNo: "ORD-2026-000001",
      warehouseId,
    });
    expect(parsed.lines).toHaveLength(1);
  });

  it("rejects an empty line list and non-positive quantities", () => {
    expect(CreateReturnInputSchema.safeParse(createPayload({ lines: [] })).success).toBe(false);
    for (const quantity of [0, -1, 1.5]) {
      expect(
        CreateReturnInputSchema.safeParse(createPayload({ lines: [{ itemId, quantity }] })).success,
      ).toBe(false);
    }
  });

  it("rejects malformed identifiers, dates and empty text", () => {
    expect(CreateReturnInputSchema.safeParse(createPayload({ warehouseId: "nope" })).success).toBe(false);
    expect(CreateReturnInputSchema.safeParse(createPayload({ customerId: "nope" })).success).toBe(false);
    expect(CreateReturnInputSchema.safeParse(createPayload({ returnNo: "  " })).success).toBe(false);
    expect(
      CreateReturnInputSchema.safeParse(
        createPayload({ lines: [{ itemId, quantity: 1, expiryDate: "31/01/2027" }] }),
      ).success,
    ).toBe(false);
  });
});

describe("DisposeReturnInputSchema", () => {
  it("accepts valid dispositions", () => {
    const parsed = DisposeReturnInputSchema.parse({
      lines: [
        { lineId, disposition: "GOOD" },
        { lineId: "66666666-6666-4666-8666-666666666666", disposition: "SCRAP" },
      ],
    });
    expect(parsed.lines).toHaveLength(2);
  });

  it("rejects empty lists, unknown dispositions and malformed line ids", () => {
    expect(DisposeReturnInputSchema.safeParse({ lines: [] }).success).toBe(false);
    expect(
      DisposeReturnInputSchema.safeParse({ lines: [{ lineId, disposition: "DONATE" }] }).success,
    ).toBe(false);
    expect(
      DisposeReturnInputSchema.safeParse({ lines: [{ lineId: "nope", disposition: "GOOD" }] }).success,
    ).toBe(false);
  });
});

describe("ListReturnsQuerySchema", () => {
  it("accepts an empty filter, a status and a warehouse", () => {
    expect(ListReturnsQuerySchema.parse({})).toEqual({});
    expect(ListReturnsQuerySchema.parse({ status: "DISPOSED" }).status).toBe("DISPOSED");
    expect(ListReturnsQuerySchema.parse({ warehouseId }).warehouseId).toBe(warehouseId);
  });

  it("rejects an unknown status and malformed warehouse id", () => {
    expect(ListReturnsQuerySchema.safeParse({ status: "OPEN" }).success).toBe(false);
    expect(ListReturnsQuerySchema.safeParse({ warehouseId: "nope" }).success).toBe(false);
  });
});

describe("return enums", () => {
  it("only allows received/disposed and good/scrap/repair", () => {
    for (const status of ["RECEIVED", "DISPOSED"]) {
      expect(ReturnStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(ReturnStatusSchema.safeParse("PENDING").success).toBe(false);
    for (const disposition of ["GOOD", "SCRAP", "REPAIR"]) {
      expect(ReturnDispositionSchema.safeParse(disposition).success).toBe(true);
    }
    expect(ReturnDispositionSchema.safeParse("RESTOCK").success).toBe(false);
  });
});
