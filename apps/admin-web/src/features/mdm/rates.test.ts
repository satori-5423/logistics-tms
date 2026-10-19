import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import {
  currencyFractionDigits,
  EMPTY_CARRIER_RATE_FILTERS,
  formatAmountInput,
  hasActiveRateFilters,
  isValidTransitDays,
  isValidValidityWindow,
  parseAmountToMinor,
  rateErrorCode,
  rateErrorMessage,
  toCarrierRateQuery,
} from "./rates.ts";

describe("carrier rate list query", () => {
  it("omits empty filters", () => {
    expect(toCarrierRateQuery(EMPTY_CARRIER_RATE_FILTERS, 1, 100)).toEqual({ page: 1, pageSize: 100 });
  });

  it("passes every filter and trims text", () => {
    expect(
      toCarrierRateQuery(
        {
          carrierId: "eeeeeeee-0000-4000-8000-000000000001",
          originCity: "  Shanghai ",
          destinationCity: "Beijing",
          serviceLevel: " EXPRESS ",
          active: "active",
        },
        2,
        50,
      ),
    ).toEqual({
      carrierId: "eeeeeeee-0000-4000-8000-000000000001",
      originCity: "Shanghai",
      destinationCity: "Beijing",
      serviceLevel: "EXPRESS",
      active: true,
      page: 2,
      pageSize: 50,
    });
  });

  it("maps the archived filter to active=false", () => {
    expect(toCarrierRateQuery({ ...EMPTY_CARRIER_RATE_FILTERS, active: "archived" }, 1, 100)).toMatchObject({
      active: false,
    });
  });

  it("detects active filters", () => {
    expect(hasActiveRateFilters(EMPTY_CARRIER_RATE_FILTERS)).toBe(false);
    expect(hasActiveRateFilters({ ...EMPTY_CARRIER_RATE_FILTERS, originCity: "  " })).toBe(false);
    expect(hasActiveRateFilters({ ...EMPTY_CARRIER_RATE_FILTERS, active: "archived" })).toBe(true);
    expect(hasActiveRateFilters({ ...EMPTY_CARRIER_RATE_FILTERS, serviceLevel: "EXPRESS" })).toBe(true);
  });
});

describe("amount conversion", () => {
  it("knows the fraction digits of a currency", () => {
    expect(currencyFractionDigits("CNY")).toBe(2);
    expect(currencyFractionDigits("JPY")).toBe(0);
    expect(currencyFractionDigits("INVALID")).toBe(2);
  });

  it("converts major units into minor units", () => {
    expect(parseAmountToMinor("123.45", "CNY")).toBe(12345);
    expect(parseAmountToMinor("123.4", "CNY")).toBe(12340);
    expect(parseAmountToMinor("123", "CNY")).toBe(12300);
    expect(parseAmountToMinor(" 12 ", "JPY")).toBe(12);
    expect(parseAmountToMinor("0", "USD")).toBe(0);
  });

  it("rejects values the currency cannot represent", () => {
    expect(parseAmountToMinor("123.456", "CNY")).toBeNull();
    expect(parseAmountToMinor("1.5", "JPY")).toBeNull();
    expect(parseAmountToMinor("-1", "CNY")).toBeNull();
    expect(parseAmountToMinor("abc", "CNY")).toBeNull();
    expect(parseAmountToMinor("", "CNY")).toBeNull();
  });

  it("renders minor units back into the form", () => {
    expect(formatAmountInput(12345, "CNY")).toBe("123.45");
    expect(formatAmountInput(5, "USD")).toBe("0.05");
    expect(formatAmountInput(8000, "JPY")).toBe("8000");
    expect(formatAmountInput(0, "CNY")).toBe("0.00");
  });
});

describe("form validation", () => {
  it("accepts open-ended and ordered validity windows", () => {
    expect(isValidValidityWindow("", "")).toBe(true);
    expect(isValidValidityWindow("2026-01-01", "")).toBe(true);
    expect(isValidValidityWindow("", "2026-01-01")).toBe(true);
    expect(isValidValidityWindow("2026-01-01", "2026-01-01")).toBe(true);
    expect(isValidValidityWindow("2026-02-01", "2026-01-31")).toBe(false);
  });

  it("validates transit days", () => {
    expect(isValidTransitDays("")).toBe(true);
    expect(isValidTransitDays(" 3 ")).toBe(true);
    expect(isValidTransitDays("0")).toBe(false);
    expect(isValidTransitDays("2.5")).toBe(false);
    expect(isValidTransitDays("abc")).toBe(false);
  });
});

describe("rate error helpers", () => {
  it("reads the code from an ApiError", () => {
    const error = new ApiError(422, { error: { code: "UNPROCESSABLE", message: "carrier is archived" } });
    expect(rateErrorCode(error)).toBe("UNPROCESSABLE");
    expect(rateErrorMessage(error)).toBe("carrier is archived");
  });

  it("falls back for other errors", () => {
    expect(rateErrorCode(new Error("boom"))).toBeUndefined();
    expect(rateErrorMessage("boom")).toBe("boom");
  });
});
