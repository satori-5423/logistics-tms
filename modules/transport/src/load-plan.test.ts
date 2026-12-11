import { describe, expect, it } from "vitest";
import { EvaluateLoadPlanInputSchema, evaluateLoadPlan } from "./load-plan.ts";

function item(id: string, weightKg: number, volumeM3: number, pieces: number) {
  return { id, weightKg, volumeM3, pieces };
}

const items = [item("a", 100, 1, 10), item("b", 50, 0.5, 5)];

describe("EvaluateLoadPlanInputSchema", () => {
  it("accepts a capacity with a single limit", () => {
    expect(EvaluateLoadPlanInputSchema.safeParse({ capacity: { maxPieces: 10 }, items }).success).toBe(true);
    expect(EvaluateLoadPlanInputSchema.safeParse({ capacity: { maxWeightKg: 0 }, items }).success).toBe(true);
  });

  it("rejects an empty capacity", () => {
    const result = EvaluateLoadPlanInputSchema.safeParse({ capacity: {}, items });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain("at least one capacity limit");
  });

  it("rejects empty, oversized or duplicated item lists", () => {
    expect(EvaluateLoadPlanInputSchema.safeParse({ capacity: { maxWeightKg: 1 }, items: [] }).success).toBe(false);
    const many = Array.from({ length: 501 }, (_, index) => item(`i${index}`, 1, 0, 1));
    expect(EvaluateLoadPlanInputSchema.safeParse({ capacity: { maxWeightKg: 1 }, items: many }).success).toBe(false);
    expect(
      EvaluateLoadPlanInputSchema.safeParse({
        capacity: { maxWeightKg: 1 },
        items: [item("a", 1, 0, 1), item("a", 2, 0, 1)],
      }).success,
    ).toBe(false);
  });

  it("rejects negative or fractional piece counts", () => {
    for (const payload of [
      { capacity: { maxPieces: 1 }, items: [item("a", -1, 0, 1)] },
      { capacity: { maxPieces: 1 }, items: [item("a", 1, -0.5, 1)] },
      { capacity: { maxPieces: 1 }, items: [item("a", 1, 0, -1)] },
      { capacity: { maxPieces: 1 }, items: [item("a", 1, 0, 1.5)] },
      { capacity: { maxPieces: -1 }, items: [item("a", 1, 0, 1)] },
    ]) {
      expect(EvaluateLoadPlanInputSchema.safeParse(payload).success).toBe(false);
    }
  });
});

describe("evaluateLoadPlan", () => {
  it("sums the dimensions and reports utilization", () => {
    const result = evaluateLoadPlan({
      capacity: { maxWeightKg: 200, maxVolumeM3: 2, maxPieces: 20 },
      items,
    });
    expect(result.totals).toEqual({ weightKg: 150, volumeM3: 1.5, pieces: 15 });
    expect(result.utilization).toEqual({ weightKg: 0.75, volumeM3: 0.75, pieces: 0.75 });
    expect(result.feasible).toBe(true);
    expect(result.exceeded).toEqual([]);
  });

  it("accepts a total exactly at the limit", () => {
    const result = evaluateLoadPlan({ capacity: { maxWeightKg: 150, maxVolumeM3: 1.5, maxPieces: 15 }, items });
    expect(result.feasible).toBe(true);
    expect(result.exceeded).toEqual([]);
    expect(result.utilization.weightKg).toBe(1);
  });

  it("flags every dimension that is over capacity in a fixed order", () => {
    const result = evaluateLoadPlan({ capacity: { maxWeightKg: 149, maxVolumeM3: 1, maxPieces: 14 }, items });
    expect(result.feasible).toBe(false);
    expect(result.exceeded).toEqual(["weightKg", "volumeM3", "pieces"]);
    expect(result.utilization.weightKg).toBeCloseTo(1.0067, 4);
  });

  it("returns null utilization for absent or zero limits and only checks present ones", () => {
    const result = evaluateLoadPlan({ capacity: { maxWeightKg: 100, maxVolumeM3: 0 }, items });
    expect(result.utilization).toEqual({ weightKg: 1.5, volumeM3: null, pieces: null });
    expect(result.exceeded).toEqual(["weightKg", "volumeM3"]);
  });

  it("treats zero-weight items as feasible with a zero limit", () => {
    const result = evaluateLoadPlan({
      capacity: { maxWeightKg: 0, maxPieces: 0 },
      items: [item("a", 0, 0, 0)],
    });
    expect(result.feasible).toBe(true);
    expect(result.utilization).toEqual({ weightKg: null, volumeM3: null, pieces: null });
  });

  it("handles a single item larger than the whole vehicle", () => {
    const result = evaluateLoadPlan({ capacity: { maxWeightKg: 10 }, items: [item("huge", 1000, 0, 1)] });
    expect(result).toMatchObject({ feasible: false, exceeded: ["weightKg"] });
  });

  it("rounds totals and utilization deterministically", () => {
    const result = evaluateLoadPlan({
      capacity: { maxWeightKg: 1 },
      items: [item("a", 0.1, 0.2, 1), item("b", 0.2, 0.2, 1)],
    });
    expect(result.totals.weightKg).toBe(0.3);
    expect(result.totals.volumeM3).toBe(0.4);
    expect(result.utilization.weightKg).toBe(0.3);
  });
});
