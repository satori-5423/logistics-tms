import { z } from "zod";

/**
 * Route optimisation for multi-stop waybills.
 *
 * Pure functions only: haversine distances, nearest neighbour construction and
 * a deterministic 2-opt improvement pass. No dependency and no external map
 * service is involved, so the endpoint stays testable and reproducible.
 */

const EARTH_RADIUS_KM = 6371.0088;
/** Distances closer than this are treated as equal and broken by stop id. */
const DISTANCE_EPSILON_KM = 1e-9;
const MAX_STOPS = 50;
const MIN_STOPS = 2;

const PointSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});

const StopSchema = PointSchema.extend({
  id: z.string().trim().min(1).max(64),
});

export const OptimizeRouteInputSchema = z
  .object({
    start: PointSchema.optional(),
    stops: z.array(StopSchema).min(MIN_STOPS).max(MAX_STOPS),
    returnToStart: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.stops.forEach((stop, index) => {
      if (seen.has(stop.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["stops", index, "id"],
          message: "stop ids must be unique",
        });
      }
      seen.add(stop.id);
    });
  });

export type OptimizeRouteInput = z.infer<typeof OptimizeRouteInputSchema>;
export type RoutePoint = z.infer<typeof PointSchema>;
export type RouteStop = z.infer<typeof StopSchema>;

export interface RouteLeg {
  /** `null` is the optional start point supplied by the caller. */
  fromId: string | null;
  /** `null` is the return to the start point; an anchor stop is a real id. */
  toId: string | null;
  distanceKm: number;
}

export interface OptimizedRoute {
  order: string[];
  legs: RouteLeg[];
  totalDistanceKm: number;
  returnToStart: boolean;
}

export function haversineKm(a: RoutePoint, b: RoutePoint): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const latA = toRad(a.lat);
  const latB = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(latA) * Math.cos(latB) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function roundKm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Greedy construction. With an explicit start the first stop is the nearest
 * one to it; without a start the first requested stop anchors the route.
 * Equal distances are broken by stop id so the result is deterministic.
 */
export function nearestNeighbor(stops: RouteStop[], start?: RoutePoint | null): RouteStop[] {
  const remaining = [...stops];
  const order: RouteStop[] = [];
  let current: RoutePoint;
  if (start) {
    current = start;
  } else {
    const anchor = remaining.shift()!;
    order.push(anchor);
    current = anchor;
  }

  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < remaining.length; index += 1) {
      const distance = haversineKm(current, remaining[index]!);
      const better =
        distance < bestDistance - DISTANCE_EPSILON_KM ||
        (Math.abs(distance - bestDistance) <= DISTANCE_EPSILON_KM &&
          remaining[index]!.id < remaining[bestIndex]!.id);
      if (better) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    const next = remaining[bestIndex]!;
    order.push(next);
    remaining.splice(bestIndex, 1);
    current = next;
  }
  return order;
}

function routeLength(order: RouteStop[], start: RoutePoint | null, returnToStart: boolean): number {
  if (order.length === 0) return 0;
  const anchor = start ?? order[0]!;
  let total = 0;
  let previous: RoutePoint = anchor;
  for (let index = start ? 0 : 1; index < order.length; index += 1) {
    const stop = order[index]!;
    total += haversineKm(previous, stop);
    previous = stop;
  }
  if (returnToStart) total += haversineKm(previous, anchor);
  return total;
}

/**
 * 2-opt improvement. Without an explicit start the anchor stop stays first on
 * an open route, because it is the origin of the trip. Only strictly shorter
 * candidates are accepted, which keeps the result deterministic.
 */
export function twoOpt(order: RouteStop[], start?: RoutePoint | null, returnToStart = false): RouteStop[] {
  const sequence = [...order];
  const fixedStart = start ?? null;
  let best = routeLength(sequence, fixedStart, returnToStart);
  const firstReversible = fixedStart || returnToStart ? 0 : 1;

  for (let round = 0; round < 100; round += 1) {
    let improved = false;
    for (let i = firstReversible; i < sequence.length - 1; i += 1) {
      for (let j = i + 1; j < sequence.length; j += 1) {
        const candidate = [
          ...sequence.slice(0, i),
          ...sequence.slice(i, j + 1).reverse(),
          ...sequence.slice(j + 1),
        ];
        const length = routeLength(candidate, fixedStart, returnToStart);
        if (length < best - DISTANCE_EPSILON_KM) {
          sequence.splice(0, sequence.length, ...candidate);
          best = length;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return sequence;
}

function buildLegs(order: RouteStop[], start: RoutePoint | null, returnToStart: boolean): { legs: RouteLeg[]; total: number } {
  const legs: RouteLeg[] = [];
  let total = 0;
  const push = (fromId: string | null, toId: string | null, from: RoutePoint, to: RoutePoint) => {
    const distance = haversineKm(from, to);
    total += distance;
    legs.push({ fromId, toId, distanceKm: roundKm(distance) });
  };

  if (start) push(null, order[0]!.id, start, order[0]!);
  for (let index = 1; index < order.length; index += 1) {
    push(order[index - 1]!.id, order[index]!.id, order[index - 1]!, order[index]!);
  }
  if (returnToStart) {
    const last = order[order.length - 1]!;
    const anchorPoint: RoutePoint = start ?? order[0]!;
    const anchorId = start ? null : order[0]!.id;
    push(last.id, anchorId, last, anchorPoint);
  }
  return { legs, total };
}

export function optimizeRoute(input: OptimizeRouteInput): OptimizedRoute {
  const start = input.start ?? null;
  const returnToStart = input.returnToStart ?? false;
  const constructed = nearestNeighbor(input.stops, start);
  const order = twoOpt(constructed, start, returnToStart);
  const { legs, total } = buildLegs(order, start, returnToStart);
  return {
    order: order.map((stop) => stop.id),
    legs,
    totalDistanceKm: roundKm(total),
    returnToStart,
  };
}
