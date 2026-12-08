import { describe, expect, it } from "vitest";
import { CsvParseError, parseCsv } from "./csv.ts";

describe("parseCsv", () => {
  it("parses a header and data rows", () => {
    expect(parseCsv("a,b,c\n1,2,3\n4,5,6")).toEqual({
      header: ["a", "b", "c"],
      records: [
        { line: 2, values: ["1", "2", "3"] },
        { line: 3, values: ["4", "5", "6"] },
      ],
    });
  });

  it("supports quoted commas and escaped quotes", () => {
    const parsed = parseCsv('customerId,remark\nabc,"needs, a ""quote"""');
    expect(parsed.records).toEqual([{ line: 2, values: ["abc", 'needs, a "quote"'] }]);
  });

  it("handles CRLF and a UTF-8 BOM", () => {
    const parsed = parseCsv("\ufeffa,b\r\n1,2\r\n3,4\r\n");
    expect(parsed.header).toEqual(["a", "b"]);
    expect(parsed.records).toEqual([
      { line: 2, values: ["1", "2"] },
      { line: 3, values: ["3", "4"] },
    ]);
  });

  it("keeps the physical line number when a quoted field spans lines", () => {
    const parsed = parseCsv('a,b\n1,"x\ny"\n2,z');
    expect(parsed.records).toEqual([
      { line: 2, values: ["1", "x\ny"] },
      { line: 4, values: ["2", "z"] },
    ]);
  });

  it("skips blank records without shifting line numbers", () => {
    const parsed = parseCsv("a,b\n\n1,2\n,,\n");
    expect(parsed.records).toEqual([{ line: 3, values: ["1", "2"] }]);
  });

  it("returns an empty result for empty input", () => {
    expect(parseCsv("")).toEqual({ header: [], records: [] });
  });

  it("rejects an unterminated quoted field", () => {
    expect(() => parseCsv('a,b\n1,"oops')).toThrow(CsvParseError);
  });
});
