import { z } from "zod";

/**
 * Deterministic packing recommendations for same-SKU cartons.
 *
 * Pure arithmetic: nothing is persisted, and the same request always returns
 * the same plan. Each SKU tries all six axis-aligned orientations in every
 * carton; the carton with the smallest inner volume that holds at least one
 * unit (size and weight) wins, ties broken by carton code.
 */

const EPSILON = 1e-9;

export const PackingCartonSchema = z.object({
  code: z.string().trim().min(1).max(64),
  innerLengthCm: z.number().positive(),
  innerWidthCm: z.number().positive(),
  innerHeightCm: z.number().positive(),
  maxWeightKg: z.number().positive(),
});
export type PackingCartonInput = z.infer<typeof PackingCartonSchema>;

export const PackingItemSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  quantity: z.number().int().positive(),
  lengthCm: z.number().positive(),
  widthCm: z.number().positive(),
  heightCm: z.number().positive(),
  weightKg: z.number().positive(),
});
export type PackingItemInput = z.infer<typeof PackingItemSchema>;

export const PackingPlanInputSchema = z
  .object({
    cartons: z.array(PackingCartonSchema).min(1).max(50),
    items: z.array(PackingItemSchema).min(1).max(200),
  })
  .superRefine((value, ctx) => {
    const codes = new Set<string>();
    value.cartons.forEach((carton, index) => {
      if (codes.has(carton.code)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["cartons", index, "code"],
          message: "carton codes must be unique",
        });
      }
      codes.add(carton.code);
    });

    const skus = new Set<string>();
    value.items.forEach((item, index) => {
      if (skus.has(item.sku)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "sku"],
          message: "item SKUs must be unique",
        });
      }
      skus.add(item.sku);
    });
  });
export type PackingPlanInput = z.infer<typeof PackingPlanInputSchema>;

export interface PackingPlanAssignment {
  sku: string;
  cartonCode: string;
  unitsPerCarton: number;
  /** Units in each carton, full cartons first and the remainder last. */
  cartons: number[];
  cartonCount: number;
}

export interface PackingPlanUnpackable {
  sku: string;
  reason: "size" | "weight";
}

export interface PackingPlan {
  assignments: PackingPlanAssignment[];
  unpackable: PackingPlanUnpackable[];
}

/** The six distinct axis-aligned orientations of a rectangular item. */
const ORIENTATIONS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function unitsAlong(spaceCm: number, itemCm: number): number {
  // The epsilon keeps exact ratios such as 0.3 / 0.1 from flooring to 2.
  return Math.max(0, Math.floor(spaceCm / itemCm + EPSILON));
}

function unitsBySize(carton: PackingCartonInput, item: PackingItemInput): number {
  const cartonDims = [carton.innerLengthCm, carton.innerWidthCm, carton.innerHeightCm] as const;
  const itemDims = [item.lengthCm, item.widthCm, item.heightCm] as const;
  let best = 0;
  for (const orientation of ORIENTATIONS) {
    const units =
      unitsAlong(cartonDims[0], itemDims[orientation[0]]) *
      unitsAlong(cartonDims[1], itemDims[orientation[1]]) *
      unitsAlong(cartonDims[2], itemDims[orientation[2]]);
    if (units > best) best = units;
  }
  return best;
}

function unitsByWeight(carton: PackingCartonInput, itemWeightKg: number): number {
  return Math.max(0, Math.floor(carton.maxWeightKg / itemWeightKg + EPSILON));
}

function cartonVolume(carton: PackingCartonInput): number {
  return carton.innerLengthCm * carton.innerWidthCm * carton.innerHeightCm;
}

function fillCartons(quantity: number, unitsPerCarton: number): number[] {
  const cartons: number[] = [];
  let remaining = quantity;
  while (remaining > 0) {
    const units = Math.min(unitsPerCarton, remaining);
    cartons.push(units);
    remaining -= units;
  }
  return cartons;
}

export function planPacking(input: PackingPlanInput): PackingPlan {
  const assignments: PackingPlanAssignment[] = [];
  const unpackable: PackingPlanUnpackable[] = [];

  for (const item of input.items) {
    let best: { carton: PackingCartonInput; unitsPerCarton: number; volume: number } | null = null;
    let anyWeightFeasible = false;

    for (const carton of input.cartons) {
      const byWeight = unitsByWeight(carton, item.weightKg);
      if (byWeight >= 1) anyWeightFeasible = true;
      if (byWeight < 1) continue;

      const bySize = unitsBySize(carton, item);
      if (bySize < 1) continue;

      const unitsPerCarton = Math.min(bySize, byWeight);
      const volume = cartonVolume(carton);
      if (
        !best ||
        volume < best.volume ||
        (volume === best.volume && compareText(carton.code, best.carton.code) < 0)
      ) {
        best = { carton, unitsPerCarton, volume };
      }
    }

    if (!best) {
      // Weight takes precedence: only report "size" when some carton could
      // carry the single item's weight but none has room for its dimensions.
      unpackable.push({ sku: item.sku, reason: anyWeightFeasible ? "size" : "weight" });
      continue;
    }

    const cartons = fillCartons(item.quantity, best.unitsPerCarton);
    assignments.push({
      sku: item.sku,
      cartonCode: best.carton.code,
      unitsPerCarton: best.unitsPerCarton,
      cartons,
      cartonCount: cartons.length,
    });
  }

  assignments.sort((left, right) => compareText(left.sku, right.sku));
  unpackable.sort((left, right) => compareText(left.sku, right.sku));
  return { assignments, unpackable };
}
