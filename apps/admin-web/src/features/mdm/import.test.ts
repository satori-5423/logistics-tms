import { describe, expect, it } from "vitest";
import {
  CsvParseError,
  importErrorKey,
  importOutcome,
  MAX_IMPORT_ROWS,
  parseCsv,
  planImport,
} from "./import.ts";

describe("parseCsv", () => {
  it("parses a header and data rows", () => {
    expect(parseCsv("Name,City\nACME,Shanghai\nGlobex,Beijing\n")).toEqual({
      headers: ["Name", "City"],
      rows: [
        ["ACME", "Shanghai"],
        ["Globex", "Beijing"],
      ],
    });
  });

  it("keeps quoted commas, doubled quotes and newlines", () => {
    const table = parseCsv('Name,Note\n"ACME, Ltd","say ""hi""\nnext"\n');
    expect(table.rows).toEqual([["ACME, Ltd", 'say "hi"\nnext']]);
  });

  it("handles CRLF, a BOM and trailing blank lines", () => {
    const table = parseCsv("\uFEFFName,City\r\nACME,Shanghai\r\n\r\n");
    expect(table).toEqual({ headers: ["Name", "City"], rows: [["ACME", "Shanghai"]] });
  });

  it("rejects an unterminated quote", () => {
    expect(() => parseCsv('Name\n"ACME')).toThrow(CsvParseError);
  });
});

describe("planImport for customers", () => {
  it("maps the export headers and ignores code and contact columns", () => {
    const table = parseCsv(
      [
        "Code,Name,City,Contact,Phone,Email",
        "C-1,ACME,Shanghai,Alice,13800000000,alice@example.com",
        "C-2,Globex,,Bob,,",
      ].join("\n"),
    );
    const plan = planImport("customers", table);
    expect(plan).toEqual({
      ok: true,
      rows: [
        {
          line: 2,
          input: { name: "ACME", city: "Shanghai", contactPhone: "13800000000", email: "alice@example.com" },
        },
        { line: 3, input: { name: "Globex" } },
      ],
      failures: [],
    });
  });

  it("accepts reordered headers regardless of case", () => {
    const table = parseCsv("email,NAME\nbob@example.com,Bob\n");
    expect(planImport("customers", table)).toMatchObject({
      ok: true,
      rows: [{ line: 2, input: { name: "Bob", email: "bob@example.com" } }],
    });
  });

  it("reports invalid rows with their line number", () => {
    const table = parseCsv("Name,Email\nACME,alice@example.com\n,broken\nGlobex,not-an-email\n");
    expect(planImport("customers", table)).toEqual({
      ok: true,
      rows: [{ line: 2, input: { name: "ACME", email: "alice@example.com" } }],
      failures: [
        { line: 3, reason: "name" },
        { line: 4, reason: "email" },
      ],
    });
  });

  it("rejects files without the required headers", () => {
    expect(planImport("customers", parseCsv("City\nShanghai\n"))).toEqual({
      ok: false,
      error: "missingHeaders",
      missing: ["Name"],
    });
  });

  it("rejects empty files and files above the row limit", () => {
    expect(planImport("customers", parseCsv("Name\n"))).toEqual({ ok: false, error: "empty" });
    const tooMany = ["Name", ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => "ACME")].join("\n");
    expect(planImport("customers", parseCsv(tooMany))).toEqual({ ok: false, error: "tooManyRows" });
  });
});

describe("planImport for items", () => {
  it("parses numbers and booleans, omitting empty optional fields", () => {
    const table = parseCsv(
      [
        "SKU,Name,Unit,Weight (kg),Volume (m3),Batch tracked,Expiry tracked",
        "SKU-1,Widget,PCS,1.25,0.5,yes,no",
        "SKU-2,Gadget,,,,",
      ].join("\n"),
    );
    expect(planImport("items", table)).toEqual({
      ok: true,
      rows: [
        {
          line: 2,
          input: { sku: "SKU-1", name: "Widget", unit: "PCS", weightKg: 1.25, volumeM3: 0.5, batchTracked: true, expiryTracked: false },
        },
        { line: 3, input: { sku: "SKU-2", name: "Gadget" } },
      ],
      failures: [],
    });
  });

  it("accepts true/false and 1/0 for booleans", () => {
    const table = parseCsv("SKU,Name,Batch tracked,Expiry tracked\nA,A,true,1\nB,B,false,0");
    const plan = planImport("items", table);
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.rows.map((row) => row.input)).toEqual([
        { sku: "A", name: "A", batchTracked: true, expiryTracked: true },
        { sku: "B", name: "B", batchTracked: false, expiryTracked: false },
      ]);
    }
  });

  it("reports invalid numbers and booleans separately", () => {
    const table = parseCsv(
      ["SKU,Name,Weight (kg),Batch tracked", "A,A,heavy,yes", "B,B,1,maybe", "C,C,,", ",D,,,"].join("\n"),
    );
    expect(planImport("items", table)).toEqual({
      ok: true,
      rows: [{ line: 4, input: { sku: "C", name: "C" } }],
      failures: [
        { line: 2, reason: "number" },
        { line: 3, reason: "boolean" },
        { line: 5, reason: "sku" },
      ],
    });
  });

  it("requires SKU and Name headers", () => {
    expect(planImport("items", parseCsv("SKU\nA\n"))).toEqual({
      ok: false,
      error: "missingHeaders",
      missing: ["Name"],
    });
  });
});

describe("importErrorKey", () => {
  it("maps API error codes to localized message keys", () => {
    expect(importErrorKey("FORBIDDEN")).toBe("mdm.import.apiError.FORBIDDEN");
    expect(importErrorKey("CONFLICT")).toBe("mdm.import.apiError.CONFLICT");
  });

  it("falls back to the internal message key for unknown codes", () => {
    expect(importErrorKey("TEAPOT")).toBe("mdm.import.apiError.INTERNAL");
    expect(importErrorKey(undefined)).toBe("mdm.import.apiError.INTERNAL");
  });
});

describe("importOutcome", () => {
  it("reports success, partial and failed runs", () => {
    expect(importOutcome(3, 0)).toBe("success");
    expect(importOutcome(2, 1)).toBe("partial");
    expect(importOutcome(0, 4)).toBe("failed");
  });
});
