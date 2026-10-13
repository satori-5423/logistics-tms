import { describe, expect, it } from "vitest";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "./format.ts";

const LANGUAGES = ["en", "zh-CN", "ja"] as const;

const timestamp = "2026-12-09T06:05:07Z";

describe("formatDateTime", () => {
  it("formats timestamps in all supported languages using Asia/Shanghai by default", () => {
    expect(formatDateTime(timestamp, { locale: "en" })).toBe("Dec 9, 2026, 2:05:07 PM");
    expect(formatDateTime(timestamp, { locale: "zh-CN" })).toBe("2026年12月9日 14:05:07");
    expect(formatDateTime(timestamp, { locale: "ja" })).toBe("2026/12/09 14:05:07");
  });

  it("moves the value into the requested time zone", () => {
    expect(formatDateTime(timestamp, { locale: "en", timeZone: "America/New_York" })).toBe(
      "Dec 9, 2026, 1:05:07 AM",
    );
    expect(formatDateTime("2026-12-09T18:30:00Z", { locale: "en" })).toBe("Dec 10, 2026, 2:30:00 AM");
  });

  it("allows the date and time styles to be overridden", () => {
    expect(
      formatDateTime(timestamp, { locale: "en", dateStyle: "short", timeStyle: "short" }),
    ).toBe("12/9/26, 2:05 PM");
  });

  it("rejects invalid dates", () => {
    expect(() => formatDateTime("not-a-date", { locale: "en" })).toThrow(RangeError);
  });
});

describe("formatDate", () => {
  it("formats dates in all supported languages", () => {
    expect(formatDate(timestamp, { locale: "en" })).toBe("Dec 9, 2026");
    expect(formatDate(timestamp, { locale: "zh-CN" })).toBe("2026年12月9日");
    expect(formatDate(timestamp, { locale: "ja" })).toBe("2026/12/09");
  });

  it("keeps date-only values on the same calendar day in every time zone", () => {
    for (const locale of LANGUAGES) {
      expect(formatDate("2026-12-09", { locale, timeZone: "America/New_York" })).toBe(
        formatDate("2026-12-09", { locale }),
      );
    }
    expect(formatDate("2026-12-09", { locale: "en", timeZone: "America/New_York" })).toBe("Dec 9, 2026");
  });
});

describe("formatNumber", () => {
  it("uses locale-aware grouping and decimal separators", () => {
    expect(formatNumber(1234567.891, { locale: "en" })).toBe("1,234,567.891");
    expect(formatNumber(1234567.891, { locale: "zh-CN" })).toBe("1,234,567.891");
    expect(formatNumber(1234567.891, { locale: "ja" })).toBe("1,234,567.891");
  });

  it("passes Intl number options through", () => {
    expect(
      formatNumber(1234567.891, { locale: "en", minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    ).toBe("1,234,567.89");
    expect(formatNumber(0.256, { locale: "en", style: "percent", maximumFractionDigits: 1 })).toBe("25.6%");
  });
});

describe("formatMoney", () => {
  it("formats minor units with the default CNY currency", () => {
    expect(formatMoney(123456, { locale: "en" })).toBe("CN¥1,234.56");
    expect(formatMoney(123456, { locale: "zh-CN" })).toBe("¥1,234.56");
    expect(formatMoney(123456, { locale: "ja" })).toBe("元\u00a01,234.56");
  });

  it("accepts contract-shaped money values", () => {
    expect(formatMoney({ amount: 123456, currency: "CNY" }, { locale: "zh-CN" })).toBe("¥1,234.56");
    expect(formatMoney({ amount: 123456, currency: "USD" }, { locale: "en" })).toBe("$1,234.56");
  });

  it("derives fraction digits from the currency", () => {
    expect(formatMoney(1234, { locale: "ja", currency: "JPY" })).toBe("￥1,234");
    expect(formatMoney({ amount: 1234567, currency: "KWD" }, { locale: "en" })).toBe("KWD\u00a01,234.567");
  });

  it("allows fraction digits to be overridden", () => {
    expect(
      formatMoney({ amount: 123456, currency: "CNY" }, {
        locale: "en",
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }),
    ).toBe("CN¥1,235");
  });
});
