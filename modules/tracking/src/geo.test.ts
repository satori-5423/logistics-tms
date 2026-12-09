import { describe, expect, it } from "vitest";
import { distanceMeters } from "./geo.ts";

describe("distanceMeters", () => {
  it("returns zero for the same point", () => {
    expect(distanceMeters({ latitude: 31.2, longitude: 121.4 }, { latitude: 31.2, longitude: 121.4 })).toBe(0);
  });

  it("measures one degree of latitude as roughly 111 km", () => {
    const meters = distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 });
    expect(meters).toBeGreaterThan(111_000);
    expect(meters).toBeLessThan(111_400);
  });

  it("is symmetric", () => {
    const a = { latitude: 31.2304, longitude: 121.4737 };
    const b = { latitude: 39.9042, longitude: 116.4074 };
    expect(distanceMeters(a, b)).toBeCloseTo(distanceMeters(b, a), 6);
  });

  it("keeps the longitude scale smaller away from the equator", () => {
    const atEquator = distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 });
    const atSixty = distanceMeters({ latitude: 60, longitude: 0 }, { latitude: 60, longitude: 1 });
    expect(atSixty).toBeLessThan(atEquator * 0.6);
    expect(atSixty).toBeGreaterThan(atEquator * 0.4);
  });
});
