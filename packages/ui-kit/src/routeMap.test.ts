import { describe, expect, it } from "vitest";
import { isValidRoutePoint, projectRoute, unwrapLongitudes } from "./routeMap.ts";

describe("unwrapLongitudes", () => {
  it("keeps a route that crosses the antimeridian continuous", () => {
    expect(unwrapLongitudes([170, -170])).toEqual([170, 190]);
    expect(unwrapLongitudes([-170, 170])).toEqual([-170, -190]);
  });

  it("leaves a normal route unchanged", () => {
    expect(unwrapLongitudes([116.4, 118.1, 121.5])).toEqual([116.4, 118.1, 121.5]);
  });
});

describe("isValidRoutePoint", () => {
  it("rejects missing or out-of-range coordinates", () => {
    expect(isValidRoutePoint({ latitude: 31.2, longitude: 121.5 })).toBe(true);
    expect(isValidRoutePoint({ latitude: Number.NaN, longitude: 121.5 })).toBe(false);
    expect(isValidRoutePoint({ latitude: 95, longitude: 121.5 })).toBe(false);
    expect(isValidRoutePoint({ latitude: 31.2, longitude: 200 })).toBe(false);
  });
});

describe("projectRoute", () => {
  it("returns null for empty or fully invalid data", () => {
    expect(projectRoute([], 390, 240)).toBeNull();
    expect(
      projectRoute(
        [
          { latitude: Number.NaN, longitude: 1 },
          { latitude: 1, longitude: Number.POSITIVE_INFINITY },
        ],
        390,
        240,
      ),
    ).toBeNull();
  });

  it("centers a single point", () => {
    const projection = projectRoute([{ latitude: 31.2, longitude: 121.5 }], 390, 240, 24);
    expect(projection).not.toBeNull();
    expect(projection!.points).toHaveLength(1);
    expect(projection!.points[0]!.x).toBeCloseTo(195);
    expect(projection!.points[0]!.y).toBeCloseTo(120);
    expect(projection!.path.startsWith("M")).toBe(true);
  });

  it("keeps every point inside the fitted viewport", () => {
    const projection = projectRoute(
      [
        { latitude: 31.2, longitude: 121.5 },
        { latitude: 30.2, longitude: 120.1 },
        { latitude: 39.9, longitude: 116.4 },
      ],
      390,
      240,
      28,
    );
    expect(projection).not.toBeNull();
    for (const point of projection!.points) {
      expect(point.x).toBeGreaterThanOrEqual(28);
      expect(point.x).toBeLessThanOrEqual(390 - 28);
      expect(point.y).toBeGreaterThanOrEqual(28);
      expect(point.y).toBeLessThanOrEqual(240 - 28);
    }
    expect(projection!.path.split(" ")).toHaveLength(3);
  });

  it("keeps north above south", () => {
    const projection = projectRoute(
      [
        { latitude: 20, longitude: 0 },
        { latitude: 40, longitude: 10 },
      ],
      390,
      240,
    );
    expect(projection).not.toBeNull();
    expect(projection!.points[1]!.y).toBeLessThan(projection!.points[0]!.y);
  });

  it("recomputes coordinates when the container width changes", () => {
    const points = [
      { latitude: 31.2, longitude: 121.5 },
      { latitude: 39.9, longitude: 116.4 },
    ];
    const narrow = projectRoute(points, 390, 240)!;
    const wide = projectRoute(points, 1200, 240)!;
    expect(narrow.points[0]!.x).not.toEqual(wide.points[0]!.x);
    expect(wide.points[0]!.x).toBeGreaterThanOrEqual(0);
    expect(wide.points[0]!.x).toBeLessThanOrEqual(1200);
  });
});
