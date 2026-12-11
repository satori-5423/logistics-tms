import { describe, expect, it } from "vitest";
import {
  BarcodeEncodingError,
  barcodeDialogZIndex,
  CODE128_PATTERNS,
  code128Checksum,
  encodeCode128,
} from "./barcode.ts";

const START_B = "11010010000";
const STOP = "1100011101011";

describe("Code 128 pattern table", () => {
  it("has 107 symbols", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
  });

  it("uses 11 modules per symbol and 13 for the stop symbol", () => {
    for (const [index, pattern] of CODE128_PATTERNS.entries()) {
      const modules = [...pattern].reduce((sum, width) => sum + Number(width), 0);
      expect(modules).toBe(index === 106 ? 13 : 11);
    }
  });

  it("has no duplicate patterns", () => {
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
  });
});

describe("barcodeDialogZIndex", () => {
  it("stacks above the app bar and the default modal layer", () => {
    const layers = { modal: 1300, drawer: 1200 };
    expect(barcodeDialogZIndex(layers)).toBe(1301);
    expect(barcodeDialogZIndex(layers)).toBeGreaterThan(layers.drawer + 1);
  });

  it("still clears the app bar when a theme lowers the modal layer", () => {
    const layers = { modal: 1100, drawer: 1200 };
    expect(barcodeDialogZIndex(layers)).toBe(1203);
    expect(barcodeDialogZIndex(layers)).toBeGreaterThan(layers.drawer + 1);
  });
});

describe("code128Checksum", () => {
  it("computes the subset B check symbol", () => {
    expect(code128Checksum("A")).toBe(34);
    expect(code128Checksum("AB")).toBe(102);
    expect(code128Checksum("SKU-1001")).toBe(57);
  });
});

describe("encodeCode128", () => {
  it("wraps the value with start B, the checksum and the stop symbol", () => {
    expect(encodeCode128("A")).toBe(`${START_B}1010001100010001011000${STOP}`);
  });

  it("uses 11 modules per data symbol plus start, check and stop", () => {
    expect(encodeCode128("A")).toHaveLength(46);
    expect(encodeCode128("AB")).toHaveLength(57);
    expect(encodeCode128("SKU-1001")).toHaveLength(123);
  });

  it("accepts the full subset B range from space to tilde", () => {
    expect(() => encodeCode128(" ")).not.toThrow();
    expect(() => encodeCode128("~")).not.toThrow();
    expect(() => encodeCode128("AZaz09-_. ")).not.toThrow();
  });

  it("rejects empty values and characters outside the subset", () => {
    expect(() => encodeCode128("")).toThrow(BarcodeEncodingError);
    expect(() => encodeCode128("a\tb")).toThrow(BarcodeEncodingError);
    expect(() => encodeCode128("caf\u00e9")).toThrow(BarcodeEncodingError);
    expect(() => encodeCode128("\u4e2d\u6587")).toThrow(BarcodeEncodingError);
  });

  it("returns bars and spaces only", () => {
    expect(encodeCode128("SKU-1001")).toMatch(/^[01]+$/);
  });
});
