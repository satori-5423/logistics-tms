import { describe, expect, it } from "vitest";
import {
  OptimizeRouteInputSchema,
  haversineKm,
  nearestNeighbor,
  optimizeRoute,
  twoOpt,
} from "./route-optimizer.ts";
import type { RouteStop } from "./route-optimizer.ts";

function stop(id: string, lat: number, lon: number): RouteStop {
  return { id, lat, lon };
}

function pathLength(order: RouteStop[], start?: { lat: number; lon: number } | null, returnToStart = false): number {
  const anchor = start ?? order[0]!;
  let total = 0;
  let previous = anchor;
  for (let index = start ? 0 : 1; index < order.length; index += 1) {
    total += haversineKm(previous, order[index]!);
    previous = order[index]!;
  }
  if (returnToStart) total += haversineKm(previous, anchor);
  return total;
}

describe("haversineKm", () => {
  it("measures the great circle distance between cities", () => {
    const shanghai = { lat: 31.2304, lon: 121.4737 };
    const beijing = { lat: 39.9042, lon: 116.4074 };
    const distance = haversineKm(shanghai, beijing);
    expect(distance).toBeGreaterThan(1040);
    expect(distance).toBeLessThan(1090);
    expect(haversineKm(beijing, shanghai)).toBeCloseTo(distance, 9);
  });

  it("is zero for the same point", () => {
    expect(haversineKm({ lat: 10, lon: 20 }, { lat: 10, lon: 20 })).toBe(0);
  });
});

describe("nearestNeighbor", () => {
  it("anchors on the first stop when no start is given", () => {
    const stops = [stop("a", 0, 0), stop("c", 0, 2), stop("b", 0, 1)];
    expect(nearestNeighbor(stops).map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("starts from the nearest stop when a start is given", () => {
    const stops = [stop("far", 0, 5), stop("near", 0, 0.5)];
    expect(nearestNeighbor(stops, { lat: 0, lon: 0 }).map((item) => item.id)).toEqual(["near", "far"]);
  });

  it("breaks equal distances by stop id", () => {
    const stops = [stop("z-east", 0, 0.1), stop("a-west", 0, -0.1)];
    expect(nearestNeighbor(stops, { lat: 0, lon: 0 }).map((item) => item.id)).toEqual(["a-west", "z-east"]);
  });
});

describe("twoOpt", () => {
  it("shortens a crossing open route while keeping the anchor first", () => {
    const a = stop("a", 0, 0);
    const b = stop("b", 0, 1);
    const c = stop("c", 1, 0);
    const d = stop("d", 1, 1);
    const crossing = [a, b, c, d];
    const improved = twoOpt(crossing, a, false);

    expect(improved[0]).toBe(a);
    expect(improved.map((item) => item.id)).toEqual(["a", "b", "d", "c"]);
    expect(pathLength(improved)).toBeLessThan(pathLength(crossing) - 1e-6);
    // Three square sides: a -> b -> d -> c on an open route.
    const expected = haversineKm(a, b) + haversineKm(b, d) + haversineKm(d, c);
    expect(pathLength(improved)).toBeCloseTo(expected, 6);
  });

  it("improves a return trip too", () => {
    const a = stop("a", 0, 0);
    const b = stop("b", 0, 1);
    const c = stop("c", 1, 0);
    const d = stop("d", 1, 1);
    const improved = twoOpt([a, b, c, d], null, true);
    expect(pathLength(improved, null, true)).toBeLessThan(pathLength([a, b, c, d], null, true) - 1e-6);
  });
});

describe("optimizeRoute", () => {
  const stops = [
    stop("s1", 31.2304, 121.4737),
    stop("s2", 31.3, 121.6),
    stop("s3", 31.1, 121.3),
    stop("s4", 31.35, 121.45),
  ];

  it("keeps every stop exactly once and reports ordered legs", () => {
    const result = optimizeRoute({ stops });
    expect([...result.order].sort()).toEqual(["s1", "s2", "s3", "s4"]);
    expect(result.order[0]).toBe("s1");
    expect(result.legs).toHaveLength(stops.length - 1);
    expect(result.legs[0]).toMatchObject({ fromId: "s1", toId: result.order[1] });
    expect(result.returnToStart).toBe(false);
    expect(result.totalDistanceKm).toBeGreaterThan(0);
  });

  it("adds the inbound leg and the return leg when a start is given", () => {
    const result = optimizeRoute({ start: { lat: 31.2, lon: 121.4 }, stops, returnToStart: true });
    expect(result.legs).toHaveLength(stops.length + 1);
    expect(result.legs[0]!.fromId).toBeNull();
    expect(result.legs[0]!.toId).toBe(result.order[0]);
    expect(result.legs.at(-1)).toMatchObject({ fromId: result.order.at(-1), toId: null });
    expect(result.legs.reduce((sum, leg) => sum + leg.distanceKm, 0)).toBeCloseTo(result.totalDistanceKm, 2);
  });

  it("returns to the anchor stop when no start is given", () => {
    const result = optimizeRoute({ stops, returnToStart: true });
    expect(result.legs.at(-1)).toMatchObject({ fromId: result.order.at(-1), toId: result.order[0] });
  });

  it("never exceeds the requested order and is deterministic", () => {
    const requested = pathLength(stops);
    const first = optimizeRoute({ stops });
    const second = optimizeRoute({ stops });
    expect(first).toEqual(second);
    expect(first.totalDistanceKm).toBeLessThanOrEqual(Math.round(requested * 1000) / 1000 + 0.001);
  });

  it("rejects invalid input", () => {
    expect(OptimizeRouteInputSchema.safeParse({ stops: [stop("a", 0, 0)] }).success).toBe(false);
    expect(
      OptimizeRouteInputSchema.safeParse({ stops: Array.from({ length: 51 }, (_, index) => stop(`s${index}`, 0, 0)) }).success,
    ).toBe(false);
    expect(OptimizeRouteInputSchema.safeParse({ stops: [stop("a", 0, 0), stop("b", 91, 0)] }).success).toBe(false);
    expect(OptimizeRouteInputSchema.safeParse({ stops: [stop("a", 0, 0), stop("b", 0, 181)] }).success).toBe(false);
    expect(OptimizeRouteInputSchema.safeParse({ stops: [stop("a", 0, 0), stop("a", 1, 1)] }).success).toBe(false);
  });
});
