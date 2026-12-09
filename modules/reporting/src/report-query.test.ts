import { describe, expect, it } from "vitest";
import { groupExpression, isValidRange, rangeBounds } from "./report-query.ts";

describe("rangeBounds", () => {
  it("turns inclusive Asia/Shanghai dates into a half-open UTC range", () => {
    expect(rangeBounds("2026-12-01", "2026-12-01")).toEqual({
      start: "2026-11-30T16:00:00.000Z",
      end: "2026-12-01T16:00:00.000Z",
    });
  });

  it("covers the whole end date", () => {
    expect(rangeBounds("2026-12-01", "2026-12-31")).toEqual({
      start: "2026-11-30T16:00:00.000Z",
      end: "2026-12-31T16:00:00.000Z",
    });
  });
});

describe("isValidRange", () => {
  it("accepts equal or ascending dates and rejects reversed ones", () => {
    expect(isValidRange("2026-12-01", "2026-12-01")).toBe(true);
    expect(isValidRange("2026-12-01", "2026-12-31")).toBe(true);
    expect(isValidRange("2026-12-31", "2026-12-01")).toBe(false);
  });
});

describe("groupExpression", () => {
  it("maps each supported grouping to a fixed expression", () => {
    expect(groupExpression("customer")).toContain("customer_id");
    expect(groupExpression("route")).toContain("origin_city");
    expect(groupExpression("day")).toContain("Asia/Shanghai");
  });
});
