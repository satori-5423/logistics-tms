import { describe, expect, it } from "vitest";
import {
  resolveFxConversion,
  selectLatestFxRate,
  type FxRate,
} from "./fx-rate-service.ts";

function rate(effectiveDate: string, value: string): Pick<FxRate, "effectiveDate" | "rate"> {
  return { effectiveDate, rate: value };
}

describe("selectLatestFxRate", () => {
  it("picks the latest effective date on or before asOf", () => {
    const rates = [rate("2026-12-01", "0.14000000"), rate("2026-12-10", "0.15000000")];
    expect(selectLatestFxRate(rates, "2026-12-15")?.effectiveDate).toBe("2026-12-10");
    expect(selectLatestFxRate(rates, "2026-12-10")?.effectiveDate).toBe("2026-12-10");
    expect(selectLatestFxRate(rates, "2026-12-05")?.effectiveDate).toBe("2026-12-01");
  });

  it("ignores future rates and returns null when none apply", () => {
    const rates = [rate("2026-12-20", "0.16000000")];
    expect(selectLatestFxRate(rates, "2026-12-15")).toBeNull();
    expect(selectLatestFxRate([], "2026-12-15")).toBeNull();
  });
});

describe("resolveFxConversion", () => {
  it("keeps same-currency conversions as identity", () => {
    expect(resolveFxConversion({ from: "CNY", to: "CNY", amount: 1234, asOf: "2026-12-15" }, null)).toEqual({
      from: "CNY",
      to: "CNY",
      amount: 1234,
      rate: 1,
      converted: 1234,
      asOf: "2026-12-15",
      effectiveDate: "2026-12-15",
    });
  });

  it("rounds converted minor units", () => {
    const result = resolveFxConversion(
      { from: "CNY", to: "USD", amount: 10, asOf: "2026-12-15" },
      rate("2026-12-10", "0.15000000"),
    );
    expect(result).toEqual({
      from: "CNY",
      to: "USD",
      amount: 10,
      rate: 0.15,
      converted: 2,
      asOf: "2026-12-15",
      effectiveDate: "2026-12-10",
    });
  });

  it("fails with 422 and names the pair and date when a report rate is missing", () => {
    try {
      resolveFxConversion(
        { from: "CNY", to: "USD", amount: 100, asOf: "2026-12-10" },
        null,
        "UNPROCESSABLE",
      );
      expect.fail("expected missing rate to throw");
    } catch (error) {
      const appError = error as { code?: string; status?: number; message?: string };
      expect(appError.code).toBe("UNPROCESSABLE");
      expect(appError.status).toBe(422);
      expect(appError.message).toContain("CNY->USD");
      expect(appError.message).toContain("2026-12-10");
    }
  });

  it("keeps stage 1 missing-rate conversion as 404", () => {
    expect(() =>
      resolveFxConversion({ from: "CNY", to: "USD", amount: 100, asOf: "2026-12-10" }, null),
    ).toThrowError(expect.objectContaining({ code: "NOT_FOUND", status: 404 }));
  });
});
