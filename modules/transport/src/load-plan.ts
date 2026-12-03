import { z } from "zod";

/**
 * Load plan feasibility check. Pure arithmetic over the supplied items and
 * vehicle capacity: nothing is persisted and no map or external service is
 * involved, so the endpoint is deterministic and cheap to test.
 */

export const LoadCapacitySchema = z
  .object({
    maxWeightKg: z.number().nonnegative().optional(),
    maxVolumeM3: z.number().nonnegative().optional(),
    maxPieces: z.number().int().nonnegative().optional(),
  })
  .refine(
    (value) => value.maxWeightKg !== undefined || value.maxVolumeM3 !== undefined || value.maxPieces !== undefined,
    { message: "at least one capacity limit is required" },
  );

const LoadItemSchema = z.object({
  id: z.string().trim().min(1).max(64),
  weightKg: z.number().nonnegative(),
  volumeM3: z.number().nonnegative(),
  pieces: z.number().int().nonnegative(),
});

export const EvaluateLoadPlanInputSchema = z
  .object({
    capacity: LoadCapacitySchema,
    items: z.array(LoadItemSchema).min(1).max(500),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.items.forEach((item, index) => {
      if (seen.has(item.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "id"],
          message: "item ids must be unique",
        });
      }
      seen.add(item.id);
    });
  });

export type EvaluateLoadPlanInput = z.infer<typeof EvaluateLoadPlanInputSchema>;
export type LoadCapacity = z.infer<typeof LoadCapacitySchema>;
export type LoadItem = z.infer<typeof LoadItemSchema>;

export const LOAD_DIMENSIONS = ["weightKg", "volumeM3", "pieces"] as const;
export type LoadDimension = (typeof LOAD_DIMENSIONS)[number];

export interface LoadPlanTotals {
  weightKg: number;
  volumeM3: number;
  pieces: number;
}

/**
 * `total / limit`, rounded to 4 decimals. `null` when the limit is absent or
 * zero, because the ratio is undefined there.
 */
export interface LoadPlanUtilization {
  weightKg: number | null;
  volumeM3: number | null;
  pieces: number | null;
}

export interface LoadPlanEvaluation {
  totals: LoadPlanTotals;
  utilization: LoadPlanUtilization;
  feasible: boolean;
  /** Dimensions whose total exceeds the limit, in a fixed order. */
  exceeded: LoadDimension[];
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function utilizationOf(total: number, limit: number | undefined): number | null {
  if (limit === undefined || limit === 0) return null;
  return round(total / limit, 4);
}

/**
 * A plan is feasible when every dimension with a limit stays at or below it;
 * a total exactly equal to the limit is accepted.
 */
export function evaluateLoadPlan(input: EvaluateLoadPlanInput): LoadPlanEvaluation {
  const totals = {
    weightKg: round(input.items.reduce((sum, item) => sum + item.weightKg, 0), 4),
    volumeM3: round(input.items.reduce((sum, item) => sum + item.volumeM3, 0), 4),
    pieces: input.items.reduce((sum, item) => sum + item.pieces, 0),
  };
  const limits = {
    weightKg: input.capacity.maxWeightKg,
    volumeM3: input.capacity.maxVolumeM3,
    pieces: input.capacity.maxPieces,
  };
  const exceeded = LOAD_DIMENSIONS.filter(
    (dimension) => limits[dimension] !== undefined && totals[dimension] > limits[dimension]!,
  );

  return {
    totals,
    utilization: {
      weightKg: utilizationOf(totals.weightKg, limits.weightKg),
      volumeM3: utilizationOf(totals.volumeM3, limits.volumeM3),
      pieces: utilizationOf(totals.pieces, limits.pieces),
    },
    feasible: exceeded.length === 0,
    exceeded,
  };
}
