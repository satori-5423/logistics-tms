import { describe, expect, it } from "vitest";
import { buildCsvFileName, collectAllPages, escapeCsvCell, toCsv } from "./export.ts";

describe("escapeCsvCell", () => {
  it("keeps simple values as they are", () => {
    expect(escapeCsvCell("Shanghai")).toBe("Shanghai");
    expect(escapeCsvCell(42)).toBe("42");
    expect(escapeCsvCell(true)).toBe("true");
  });

  it("renders empty cells for null and undefined", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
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
    expect(escapeCsvCell("=HYPERLINK(\"http://x\",\"y\")")).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
  });

  it("does not guard a formula character that is not leading", () => {
    expect(escapeCsvCell("A=1")).toBe("A=1");
  });
});

describe("toCsv", () => {
  it("writes a CRLF document with a trailing newline", () => {
    expect(toCsv(["code", "name"], [["C1", "ACME, Ltd"]])).toBe('code,name\r\nC1,"ACME, Ltd"\r\n');
  });

  it("keeps ragged rows aligned with empty cells", () => {
    expect(toCsv(["a", "b", "c"], [["1", null, "3"]])).toBe("a,b,c\r\n1,,3\r\n");
  });

  it("writes only the header when there are no rows", () => {
    expect(toCsv(["a", "b"], [])).toBe("a,b\r\n");
  });
});

describe("collectAllPages", () => {
  it("walks pages until the reported total is reached", async () => {
    const pages = [
      { items: ["a", "b"], total: 3 },
      { items: ["c"], total: 3 },
    ];
    const calls: number[] = [];
    const items = await collectAllPages(async (page) => {
      calls.push(page);
      return pages[page - 1] ?? { items: [], total: 3 };
    });
    expect(items).toEqual(["a", "b", "c"]);
    expect(calls).toEqual([1, 2]);
  });

  it("stops on an empty page even when total is larger", async () => {
    const calls: number[] = [];
    const items = await collectAllPages(async (page) => {
      calls.push(page);
      return page === 1 ? { items: ["a"], total: 99 } : { items: [], total: 99 };
    });
    expect(items).toEqual(["a"]);
    expect(calls).toEqual([1, 2]);
  });

  it("does a single request when one page covers the total", async () => {
    let calls = 0;
    const items = await collectAllPages(async () => {
      calls += 1;
      return { items: ["a", "b"], total: 2 };
    });
    expect(items).toEqual(["a", "b"]);
    expect(calls).toBe(1);
  });
});

describe("buildCsvFileName", () => {
  it("appends the local date", () => {
    expect(buildCsvFileName("customers", new Date(2026, 11, 9))).toBe("customers-2026-12-09.csv");
    expect(buildCsvFileName("carrier-rates", new Date(2027, 0, 5))).toBe("carrier-rates-2027-01-05.csv");
  });
});
