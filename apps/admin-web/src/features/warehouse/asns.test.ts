import { describe, expect, it } from "vitest";
import type { AsnLine } from "@logistics/api-client";
import {
  canReceiveAsn,
  defaultAsnNo,
  findScannableLine,
  parseAsnQuantity,
  parseReceiveQuantity,
  toIsoTimestamp,
  validateAsnDraft,
  type AsnDraft,
} from "./asns.ts";

function line(overrides: Partial<AsnLine>): AsnLine {
  return {
    id: "l1",
    lineNo: 1,
    itemId: "i1",
    itemName: "Widget",
    quantity: 10,
    receivedQuantity: 0,
    remainingQuantity: 10,
    batch: null,
    expiryDate: null,
    ...overrides,
  };
}

const items = [
  { id: "i1", sku: "SKU-1" },
  { id: "i2", sku: "SKU-2" },
];

describe("ASN scan matching", () => {
  it("matches an item SKU case-insensitively and ignores whitespace", () => {
    const result = findScannableLine([line({})], items, "  sku-1 ", {});
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.line.id).toBe("l1");
  });

  it("reports unmatched codes", () => {
    expect(findScannableLine([line({})], items, "NOPE", {})).toEqual({ ok: false, reason: "notFound" });
    expect(findScannableLine([line({})], items, "  ", {})).toEqual({ ok: false, reason: "notFound" });
  });

  it("skips lines already fully received in the draft", () => {
    const result = findScannableLine([line({})], items, "SKU-1", { l1: 10 });
    expect(result).toEqual({ ok: false, reason: "full" });
  });

  it("counts the current draft against the remaining quantity", () => {
    const result = findScannableLine([line({})], items, "SKU-1", { l1: 9 });
    expect(result.ok).toBe(true);
    expect(findScannableLine([line({})], items, "SKU-1", { l1: 10 }).ok).toBe(false);
  });

  it("picks the next line with remaining quantity when an item has several lines", () => {
    const lines = [
      line({ id: "l1", remainingQuantity: 0 }),
      line({ id: "l2", remainingQuantity: 5, batch: "B1" }),
    ];
    const result = findScannableLine(lines, items, "SKU-1", {});
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.line.id).toBe("l2");
  });

  it("ignores lines for other items", () => {
    const lines = [line({ id: "l2", itemId: "i2" })];
    expect(findScannableLine(lines, items, "SKU-1", {})).toEqual({ ok: false, reason: "notFound" });
  });
});

describe("ASN receive quantity validation", () => {
  it("accepts whole numbers within the remaining quantity", () => {
    expect(parseReceiveQuantity("3", 5)).toBe(3);
    expect(parseReceiveQuantity("5", 5)).toBe(5);
    expect(parseReceiveQuantity(" 2 ", 5)).toBe(2);
  });

  it("rejects zero, negatives, decimals and over-receipts", () => {
    expect(parseReceiveQuantity("0", 5)).toBeNull();
    expect(parseReceiveQuantity("-1", 5)).toBeNull();
    expect(parseReceiveQuantity("1.5", 5)).toBeNull();
    expect(parseReceiveQuantity("6", 5)).toBeNull();
    expect(parseReceiveQuantity("", 5)).toBeNull();
  });

  it("only allows receiving expected or partial ASNs", () => {
    expect(canReceiveAsn("EXPECTED")).toBe(true);
    expect(canReceiveAsn("PARTIAL")).toBe(true);
    expect(canReceiveAsn("RECEIVED")).toBe(false);
    expect(canReceiveAsn("CANCELLED")).toBe(false);
  });
});

describe("ASN creation", () => {
  function draft(overrides: Partial<AsnDraft> = {}): AsnDraft {
    return {
      asnNo: "ASN-20261213-090000",
      warehouseId: "w1",
      supplierName: "ACME Supply",
      expectedAt: "2026-12-20T10:30",
      lines: [{ itemId: "i1", quantity: "5", batch: "B1", expiryDate: "2027-01-31" }],
      ...overrides,
    };
  }

  it("builds a trimmed payload with optional batch and expiry", () => {
    const result = validateAsnDraft(draft());
    expect(result.valid).toBe(true);
    expect(result.input).toEqual({
      asnNo: "ASN-20261213-090000",
      warehouseId: "w1",
      supplierName: "ACME Supply",
      expectedAt: new Date("2026-12-20T10:30").toISOString(),
      lines: [{ itemId: "i1", quantity: 5, batch: "B1", expiryDate: "2027-01-31" }],
    });
  });

  it("omits empty optional fields", () => {
    const result = validateAsnDraft(
      draft({ lines: [{ itemId: "i1", quantity: "2", batch: "  ", expiryDate: "" }] }),
    );
    expect(result.input?.lines).toEqual([{ itemId: "i1", quantity: 2 }]);
  });

  it("flags missing header fields and invalid dates", () => {
    const result = validateAsnDraft(
      draft({ asnNo: " ", warehouseId: "", supplierName: " ", expectedAt: "not-a-date" }),
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toMatchObject({
      asnNo: true,
      warehouseId: true,
      supplierName: true,
      expectedAt: true,
    });
    expect(result.input).toBeNull();
  });

  it("flags empty lines, invalid quantities and bad expiry dates", () => {
    const result = validateAsnDraft(
      draft({
        lines: [
          { itemId: "", quantity: "5", batch: "", expiryDate: "" },
          { itemId: "i1", quantity: "0", batch: "", expiryDate: "" },
          { itemId: "i1", quantity: "1.5", batch: "", expiryDate: "2027-13-01" },
        ],
      }),
    );
    expect(result.valid).toBe(false);
    expect(result.errors.lineItem).toEqual([true, false, false]);
    expect(result.errors.lineQuantity).toEqual([false, true, true]);
    expect(result.errors.lineExpiry).toEqual([false, false, true]);
    expect(result.errors.noLines).toBe(false);
    expect(validateAsnDraft(draft({ lines: [] })).errors.noLines).toBe(true);
  });

  it("generates ASN numbers from the local date and time", () => {
    expect(defaultAsnNo(new Date(2026, 11, 13, 9, 5, 7))).toBe("ASN-20261213-090507");
  });

  it("converts datetime-local values and rejects empty/invalid ones", () => {
    expect(toIsoTimestamp("2026-12-20T10:30")).toBe(new Date("2026-12-20T10:30").toISOString());
    expect(toIsoTimestamp("")).toBeNull();
    expect(toIsoTimestamp("not-a-date")).toBeNull();
  });

  it("only accepts positive whole quantities", () => {
    expect(parseAsnQuantity("5")).toBe(5);
    expect(parseAsnQuantity(" 2 ")).toBe(2);
    for (const value of ["0", "-1", "1.5", "", "abc"]) {
      expect(parseAsnQuantity(value)).toBeNull();
    }
  });
});
