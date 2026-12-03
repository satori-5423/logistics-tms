import { describe, expect, it } from "vitest";
import { escapeCsvCell } from "./csv.ts";

describe("escapeCsvCell", () => {
  it("keeps simple values as they are", () => {
    expect(escapeCsvCell("Shanghai")).toBe("Shanghai");
    expect(escapeCsvCell(42)).toBe("42");
    expect(escapeCsvCell(true)).toBe("true");
  });

  it("renders empty cells for null, undefined and empty strings", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
    expect(escapeCsvCell("")).toBe("");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(escapeCsvCell("Shanghai, CN")).toBe('"Shanghai, CN"');
    expect(escapeCsvCell('ACME "Best" Ltd')).toBe('"ACME ""Best"" Ltd"');
    expect(escapeCsvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(escapeCsvCell("line1\r\nline2")).toBe('"line1\r\nline2"');
  });

  it("neutralises formula injection", () => {
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+1")).toBe("'+1");
    expect(escapeCsvCell("-1")).toBe("'-1");
    expect(escapeCsvCell("@cmd")).toBe("'@cmd");
  });

  it("quotes a guarded value when it also contains a comma", () => {
    expect(escapeCsvCell('=HYPERLINK("http://x","y")')).toBe(
      '"\'=HYPERLINK(""http://x"",""y"")"',
    );
  });

  it("does not guard a formula character that is not leading", () => {
    expect(escapeCsvCell("A=1")).toBe("A=1");
  });
});
