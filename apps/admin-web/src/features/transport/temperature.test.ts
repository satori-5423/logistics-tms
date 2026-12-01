import { describe, expect, it } from "vitest";
import {
  formatTemperature,
  isDateOnly,
  temperatureAlertQuery,
  validateTemperatureRange,
} from "./temperature.ts";

describe("validateTemperatureRange", () => {
  it("allows empty bounds and rejects invalid or inverted dates", () => {
    expect(validateTemperatureRange("", "")).toBeNull();
    expect(validateTemperatureRange("2026-12-01", "")).toBeNull();
    expect(validateTemperatureRange("2026-12-01", "2026-12-31")).toBeNull();
    expect(validateTemperatureRange("2026-12-01", "2026-12-32")).toBe("toInvalid");
    expect(validateTemperatureRange("", "2026-12-31")).toBeNull();
    expect(validateTemperatureRange("2026-12-31", "2026-12-01")).toBe("rangeInvalid");
  });

  it("validates real calendar dates", () => {
    expect(isDateOnly("2024-02-29")).toBe(true);
    expect(isDateOnly("2026-02-29")).toBe(false);
  });
});

describe("temperatureAlertQuery", () => {
  it("converts date-only bounds to UTC day boundaries", () => {
    expect(temperatureAlertQuery("2026-12-01", "2026-12-31")).toEqual({
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-31T23:59:59.999Z",
    });
  });

  it("omits empty bounds", () => {
    expect(temperatureAlertQuery("", "")).toEqual({});
    expect(temperatureAlertQuery("2026-12-01", "")).toEqual({
      from: "2026-12-01T00:00:00.000Z",
    });
  });
});

describe("formatTemperature", () => {
  it("keeps one decimal place", () => {
    expect(formatTemperature(2.5, "en")).toBe("2.5");
    expect(formatTemperature(-18, "en")).toBe("-18.0");
  });
});
