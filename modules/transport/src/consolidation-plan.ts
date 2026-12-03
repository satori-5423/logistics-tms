import { z } from "zod";
import { TimestampSchema } from "@logistics/contracts";
import type { LoadCapacity, LoadPlanEvaluation, LoadPlanTotals, LoadPlanUtilization } from "./load-plan.ts";
import { evaluateLoadPlan, LoadCapacitySchema } from "./load-plan.ts";

/**
 * Deterministic consolidation planning (multi-waybill loads). Pure arithmetic:
 * nothing is persisted, capacity is checked through `evaluateLoadPlan`, and
 * the same request always returns the same plan.
 *
 * Waybills are grouped by destination city, then packed per destination in
 * readyAt order (missing readyAt first), ties broken by waybillNo, using
 * first-fit into the existing loads of that destination. A waybill that alone
 * exceeds the vehicle capacity is reported in `unassigned` without blocking
 * the others.
 */

export const ConsolidationWaybillSchema = z.object({
  waybillNo: z.string().trim().min(1).max(64),
  destinationCity: z.string().trim().min(1).max(120),
  readyAt: TimestampSchema.optional(),
  weightKg: z.number().nonnegative(),
  volumeM3: z.number().nonnegative(),
  pieces: z.number().int().nonnegative(),
});
export type ConsolidationWaybillInput = z.infer<typeof ConsolidationWaybillSchema>;

export const ConsolidationPlanInputSchema = z
  .object({
    capacity: LoadCapacitySchema,
    waybills: z.array(ConsolidationWaybillSchema).min(1).max(200),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.waybills.forEach((waybill, index) => {
      if (seen.has(waybill.waybillNo)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["waybills", index, "waybillNo"],
          message: "waybill numbers must be unique",
        });
      }
      seen.add(waybill.waybillNo);
    });
  });
export type ConsolidationPlanInput = z.infer<typeof ConsolidationPlanInputSchema>;

export interface ConsolidationWaybill {
  waybillNo: string;
  destinationCity: string;
  readyAt: string | null;
  weightKg: number;
  volumeM3: number;
  pieces: number;
}

export interface ConsolidationLoad {
  destinationCity: string;
  /** Sorted by waybillNo for a stable presentation, whatever the pack order. */
  waybills: ConsolidationWaybill[];
  totals: LoadPlanTotals;
  utilization: LoadPlanUtilization;
}

export interface UnassignedWaybill {
  waybillNo: string;
  reason: "capacity";
}

export interface ConsolidationPlan {
  /** Sorted by destinationCity; loads of one city keep first-fit creation order. */
  loads: ConsolidationLoad[];
  /** Sorted by waybillNo. */
  unassigned: UnassignedWaybill[];
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Missing readyAt means ready immediately, so it sorts before timestamps. */
function compareProcessingOrder(left: ConsolidationWaybill, right: ConsolidationWaybill): number {
  const leftTime = left.readyAt === null ? Number.NEGATIVE_INFINITY : Date.parse(left.readyAt);
  const rightTime = right.readyAt === null ? Number.NEGATIVE_INFINITY : Date.parse(right.readyAt);
  if (leftTime !== rightTime) return leftTime < rightTime ? -1 : 1;
  return compareText(left.waybillNo, right.waybillNo);
}

function evaluateBin(capacity: LoadCapacity, bin: ConsolidationWaybill[]): LoadPlanEvaluation {
  return evaluateLoadPlan({
    capacity,
    items: bin.map((waybill) => ({
      id: waybill.waybillNo,
      weightKg: waybill.weightKg,
      volumeM3: waybill.volumeM3,
      pieces: waybill.pieces,
    })),
  });
}

export function planConsolidation(input: ConsolidationPlanInput): ConsolidationPlan {
  const { capacity } = input;
  const unassigned: UnassignedWaybill[] = [];
  const groups = new Map<string, ConsolidationWaybill[]>();

  for (const waybill of input.waybills) {
    const normalized: ConsolidationWaybill = {
      waybillNo: waybill.waybillNo,
      destinationCity: waybill.destinationCity,
      readyAt: waybill.readyAt ?? null,
      weightKg: waybill.weightKg,
      volumeM3: waybill.volumeM3,
      pieces: waybill.pieces,
    };
    const existing = groups.get(normalized.destinationCity);
    if (existing) existing.push(normalized);
    else groups.set(normalized.destinationCity, [normalized]);
  }

  const loads: ConsolidationLoad[] = [];
  for (const destinationCity of [...groups.keys()].sort(compareText)) {
    const ordered = [...groups.get(destinationCity)!].sort(compareProcessingOrder);
    const bins: ConsolidationWaybill[][] = [];

    for (const waybill of ordered) {
      if (!evaluateBin(capacity, [waybill]).feasible) {
        unassigned.push({ waybillNo: waybill.waybillNo, reason: "capacity" });
        continue;
      }
      let placed = false;
      for (const bin of bins) {
        if (evaluateBin(capacity, [...bin, waybill]).feasible) {
          bin.push(waybill);
          placed = true;
          break;
        }
      }
      if (!placed) bins.push([waybill]);
    }

    for (const bin of bins) {
      const evaluation = evaluateBin(capacity, bin);
      loads.push({
        destinationCity,
        waybills: [...bin].sort((left, right) => compareText(left.waybillNo, right.waybillNo)),
        totals: evaluation.totals,
        utilization: evaluation.utilization,
      });
    }
  }

  unassigned.sort((left, right) => compareText(left.waybillNo, right.waybillNo));
  return { loads, unassigned };
}
