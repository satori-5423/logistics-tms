import { describe, expect, it } from "vitest";
import type { AsnLine } from "@logistics/api-client";
import { canReceiveAsn, findScannableLine, parseReceiveQuantity } from "./asns.ts";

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
