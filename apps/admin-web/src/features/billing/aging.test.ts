import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import type { Customer } from "@logistics/contracts";
import { defaultAgingAsOf, fetchAllCustomers, formatAgingMoney, isForbidden } from "./aging.ts";

describe("defaultAgingAsOf", () => {
  it("uses the Shanghai calendar date", () => {
    expect(defaultAgingAsOf(new Date("2026-12-09T12:00:00.000Z"))).toBe("2026-12-09");
    expect(defaultAgingAsOf(new Date("2026-12-31T16:30:00.000Z"))).toBe("2027-01-01");
  });
});

describe("formatAgingMoney", () => {
  it("uses currency-specific fraction digits", () => {
    expect(formatAgingMoney(125000, "CNY", "en")).toContain("1,250.00");
    expect(formatAgingMoney(125000, "JPY", "en")).toContain("125,000");
    expect(formatAgingMoney(125000, "JPY", "en")).not.toContain(".");
  });
});

describe("isForbidden", () => {
  it("recognizes API permission failures", () => {
    expect(
      isForbidden(new ApiError(403, { error: { code: "FORBIDDEN", message: "denied" } })),
    ).toBe(true);
    expect(
      isForbidden(new ApiError(500, { error: { code: "INTERNAL", message: "boom" } })),
    ).toBe(false);
  });
});

describe("fetchAllCustomers", () => {
  it("loads every page until the reported total is reached", async () => {
    const all = Array.from({ length: 250 }, (_, index) => ({ id: `c-${index}` }) as Customer);
    const pages: number[] = [];
    const result = await fetchAllCustomers(async ({ page, pageSize }) => {
      pages.push(page);
      const start = (page - 1) * pageSize;
      return { items: all.slice(start, start + pageSize), total: all.length };
    });
    expect(result).toHaveLength(250);
    expect(pages).toEqual([1, 2]);
  });

  it("stops after an empty page", async () => {
    let calls = 0;
    const result = await fetchAllCustomers(async () => {
      calls += 1;
      return { items: [], total: 0 };
    });
    expect(result).toEqual([]);
    expect(calls).toBe(1);
  });
});
