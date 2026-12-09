import { describe, expect, it } from "vitest";
import { isValidRoutePoint, projectRoute, routeProgressAt, unwrapLongitudes } from "./routeMap.ts";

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

describe("routeProgressAt", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
  ];

  it("clamps progress and treats NaN as zero", () => {
    const low = routeProgressAt(points, -0.5)!;
    expect(low.progress).toBe(0);
    expect(low.point).toEqual({ x: 0, y: 0 });
    expect(low.path).toBe("M0.00,0.00");

    const high = routeProgressAt(points, 2)!;
    expect(high.progress).toBe(1);
    expect(high.point).toEqual({ x: 100, y: 100 });
    expect(high.path).toBe("M0.00,0.00 L100.00,0.00 L100.00,100.00");

    const nan = routeProgressAt(points, Number.NaN)!;
    expect(nan.progress).toBe(0);
    expect(nan.point).toEqual({ x: 0, y: 0 });
  });

  it("interpolates by total polyline length", () => {
    const quarter = routeProgressAt(points, 0.25)!;
    expect(quarter.point).toEqual({ x: 50, y: 0 });
    expect(quarter.path).toBe("M0.00,0.00 L50.00,0.00");

    const middle = routeProgressAt(points, 0.5)!;
    expect(middle.point).toEqual({ x: 100, y: 0 });
    expect(middle.path).toBe("M0.00,0.00 L100.00,0.00");

    const threeQuarter = routeProgressAt(points, 0.75)!;
    expect(threeQuarter.point).toEqual({ x: 100, y: 50 });
    expect(threeQuarter.path).toBe("M0.00,0.00 L100.00,0.00 L100.00,50.00");
  });

  it("keeps endpoints exact at 0 and 1 and handles degenerate routes", () => {
    expect(routeProgressAt(points, 0)!.point).toEqual({ x: 0, y: 0 });
    expect(routeProgressAt(points, 1)!.point).toEqual({ x: 100, y: 100 });
    expect(routeProgressAt([], 0.5)).toBeNull();
    expect(routeProgressAt([{ x: 5, y: 5 }], 0.5)).toBeNull();

    const same = [
      { x: 5, y: 5 },
      { x: 5, y: 5 },
    ];
    expect(routeProgressAt(same, 0.5)).toEqual({
      progress: 0.5,
      point: { x: 5, y: 5 },
      path: "M5.00,5.00",
    });
  });
});
