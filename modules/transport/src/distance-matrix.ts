import { z } from "zod";
import { haversineKm } from "./route-optimizer.ts";

/**
 * Pairwise great circle distances between points. Pure computation over the
 * supplied coordinates using the same haversine implementation as the route
 * optimiser (earth radius 6371.0088 km); nothing is persisted.
 */

export const DistanceMatrixPointSchema = z.object({
  id: z.string().trim().min(1).max(64),
  latitude: z
    .number()
    .refine(Number.isFinite, { message: "latitude must be a finite number" })
    .min(-90)
    .max(90),
  longitude: z
    .number()
    .refine(Number.isFinite, { message: "longitude must be a finite number" })
    .min(-180)
    .max(180),
});
export type DistanceMatrixPoint = z.infer<typeof DistanceMatrixPointSchema>;

export const DistanceMatrixInputSchema = z
  .object({
    points: z.array(DistanceMatrixPointSchema).min(2).max(50),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.points.forEach((point, index) => {
      if (seen.has(point.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["points", index, "id"],
          message: "point ids must be unique",
        });
      }
      seen.add(point.id);
    });
  });
export type DistanceMatrixInput = z.infer<typeof DistanceMatrixInputSchema>;

export interface DistanceMatrix {
  /** Point ids in request order. */
  ids: string[];
  /** Symmetric distance matrix in km, rounded to 3 decimals, diagonal 0. */
  km: number[][];
}

function roundKm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function distanceMatrix(points: DistanceMatrixPoint[]): DistanceMatrix {
  const ids = points.map((point) => point.id);
  const km: number[][] = Array.from({ length: points.length }, () => new Array<number>(points.length).fill(0));

  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      // Compute each pair once and mirror it so symmetry is exact.
      const distance = roundKm(
        haversineKm(
          { lat: points[i]!.latitude, lon: points[i]!.longitude },
          { lat: points[j]!.latitude, lon: points[j]!.longitude },
        ),
      );
      km[i]![j] = distance;
      km[j]![i] = distance;
    }
  }
  return { ids, km };
}
