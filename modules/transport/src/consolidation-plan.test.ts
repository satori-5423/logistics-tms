import { describe, expect, it } from "vitest";
import { ConsolidationPlanInputSchema, planConsolidation } from "./consolidation-plan.ts";

function waybill(
  waybillNo: string,
  destinationCity: string,
  weightKg: number,
  extra: Partial<{
    readyAt: string;
    volumeM3: number;
    pieces: number;
  }> = {},
) {
  return {
    waybillNo,
    destinationCity,
    weightKg,
    volumeM3: extra.volumeM3 ?? 0,
    pieces: extra.pieces ?? 1,
    ...(extra.readyAt ? { readyAt: extra.readyAt } : {}),
  };
}

describe("ConsolidationPlanInputSchema", () => {
  it("trims identifiers and accepts optional readyAt", () => {
    const parsed = ConsolidationPlanInputSchema.parse({
      capacity: { maxWeightKg: 10 },
      waybills: [waybill(" w1 ", " Ningbo ", 5, { readyAt: "2026-12-16T08:00:00+08:00" })],
    });
    expect(parsed.waybills[0]).toMatchObject({ waybillNo: "w1", destinationCity: "Ningbo" });
  });

  it("rejects empty or missing capacity", () => {
    expect(
      ConsolidationPlanInputSchema.safeParse({ capacity: {}, waybills: [waybill("w1", "Ningbo", 1)] }).success,
    ).toBe(false);
  });

  it("rejects empty, oversized or duplicated waybill lists", () => {
    expect(ConsolidationPlanInputSchema.safeParse({ capacity: { maxWeightKg: 1 }, waybills: [] }).success).toBe(false);
    const many = Array.from({ length: 201 }, (_, index) => waybill(`w${index}`, "Ningbo", 1));
    expect(ConsolidationPlanInputSchema.safeParse({ capacity: { maxWeightKg: 1 }, waybills: many }).success).toBe(false);
    const duplicated = ConsolidationPlanInputSchema.safeParse({
      capacity: { maxWeightKg: 1 },
      waybills: [waybill("w1", "Ningbo", 1), waybill("w1", "Beijing", 1)],
    });
    expect(duplicated.success).toBe(false);
  });

  it("rejects negative, fractional piece or malformed timestamp values", () => {
    for (const bad of [
      waybill("w1", "Ningbo", -1),
      waybill("w1", "Ningbo", 1, { volumeM3: -0.1 }),
      waybill("w1", "Ningbo", 1, { pieces: 1.5 }),
      waybill("w1", "Ningbo", 1, { readyAt: "2026-12-16T08:00:00" }),
      waybill("", "Ningbo", 1),
    ]) {
      expect(ConsolidationPlanInputSchema.safeParse({ capacity: { maxWeightKg: 1 }, waybills: [bad] }).success).toBe(
        false,
      );
    }
  });
});

describe("planConsolidation", () => {
  it("packs one destination first-fit in readyAt order", () => {
    const plan = planConsolidation({
      capacity: { maxWeightKg: 10 },
      waybills: [
        waybill("a", "Ningbo", 6, { readyAt: "2026-12-16T01:00:00Z" }),
        waybill("b", "Ningbo", 6, { readyAt: "2026-12-16T02:00:00Z" }),
        waybill("c", "Ningbo", 4, { readyAt: "2026-12-16T03:00:00Z" }),
      ],
    });
    expect(plan.unassigned).toEqual([]);
    expect(plan.loads).toHaveLength(2);
    // c fits into the first load (6 + 4), b starts the second.
    expect(plan.loads[0]).toMatchObject({
      destinationCity: "Ningbo",
      waybills: [{ waybillNo: "a" }, { waybillNo: "c" }],
      totals: { weightKg: 10, volumeM3: 0, pieces: 2 },
      utilization: { weightKg: 1, volumeM3: null, pieces: null },
    });
    expect(plan.loads[1]!.waybills.map((item) => item.waybillNo)).toEqual(["b"]);
  });

  it("keeps destinations apart and sorts loads by destination city", () => {
    const plan = planConsolidation({
      capacity: { maxWeightKg: 10 },
      waybills: [waybill("n1", "Ningbo", 5), waybill("b1", "Beijing", 5)],
    });
    expect(plan.loads.map((load) => [load.destinationCity, load.waybills.map((item) => item.waybillNo)])).toEqual([
      ["Beijing", ["b1"]],
      ["Ningbo", ["n1"]],
    ]);
  });

  it("treats missing readyAt as ready first", () => {
    const plan = planConsolidation({
      capacity: { maxWeightKg: 10 },
      waybills: [
        waybill("a", "Ningbo", 5, { readyAt: "2026-12-16T01:00:00Z" }),
        waybill("z", "Ningbo", 6),
      ],
    });
    expect(plan.loads.map((load) => load.waybills.map((item) => item.waybillNo))).toEqual([["z"], ["a"]]);
  });

  it("breaks readyAt ties by waybillNo", () => {
    const readyAt = "2026-12-16T01:00:00Z";
    const plan = planConsolidation({
      capacity: { maxWeightKg: 10 },
      waybills: [
        waybill("b", "Ningbo", 6, { readyAt }),
        waybill("c", "Ningbo", 4, { readyAt }),
        waybill("a", "Ningbo", 6, { readyAt }),
      ],
    });
    // Order a(6), b(6), c(4): c joins a; b starts the second load.
    expect(plan.loads.map((load) => load.waybills.map((item) => item.waybillNo))).toEqual([["a", "c"], ["b"]]);
  });

  it("keeps a load that exactly fills the capacity", () => {
    const plan = planConsolidation({
      capacity: { maxWeightKg: 200, maxVolumeM3: 2, maxPieces: 10 },
      waybills: [
        waybill("w1", "Ningbo", 100, { volumeM3: 1, pieces: 5 }),
        waybill("w2", "Ningbo", 100, { volumeM3: 1, pieces: 5 }),
      ],
    });
    expect(plan.loads).toHaveLength(1);
    expect(plan.loads[0]!.totals).toEqual({ weightKg: 200, volumeM3: 2, pieces: 10 });
    expect(plan.loads[0]!.utilization).toEqual({ weightKg: 1, volumeM3: 1, pieces: 1 });
  });

  it("reports oversize waybills as unassigned without blocking the rest", () => {
    const plan = planConsolidation({
      capacity: { maxWeightKg: 10 },
      waybills: [
        waybill("z-big", "Ningbo", 11),
        waybill("small", "Ningbo", 5),
        waybill("a-big", "Beijing", 20),
      ],
    });
    expect(plan.unassigned).toEqual([
      { waybillNo: "a-big", reason: "capacity" },
      { waybillNo: "z-big", reason: "capacity" },
    ]);
    expect(plan.loads).toHaveLength(1);
    expect(plan.loads[0]!.waybills.map((item) => item.waybillNo)).toEqual(["small"]);
  });

  it("sorts waybills within a load by waybillNo", () => {
    const plan = planConsolidation({
      capacity: { maxWeightKg: 10 },
      waybills: [
        waybill("m", "Ningbo", 3, { readyAt: "2026-12-16T01:00:00Z" }),
        waybill("a", "Ningbo", 3, { readyAt: "2026-12-16T02:00:00Z" }),
      ],
    });
    expect(plan.loads[0]!.waybills.map((item) => item.waybillNo)).toEqual(["a", "m"]);
  });

  it("computes totals and utilization per load", () => {
    const plan = planConsolidation({
      capacity: { maxWeightKg: 200, maxVolumeM3: 2 },
      waybills: [
        waybill("w1", "Ningbo", 100, { volumeM3: 1, pieces: 1 }),
        waybill("w2", "Ningbo", 50, { volumeM3: 0.5, pieces: 2 }),
      ],
    });
    expect(plan.loads[0]!.totals).toEqual({ weightKg: 150, volumeM3: 1.5, pieces: 3 });
    expect(plan.loads[0]!.utilization).toEqual({ weightKg: 0.75, volumeM3: 0.75, pieces: null });
  });

  it("is deterministic regardless of input order", () => {
    const waybills = [
      waybill("w3", "Ningbo", 4, { readyAt: "2026-12-16T02:00:00Z" }),
      waybill("w1", "Beijing", 7),
      waybill("w4", "Ningbo", 6, { readyAt: "2026-12-16T01:00:00Z" }),
      waybill("w2", "Beijing", 5, { readyAt: "2026-12-16T03:00:00Z" }),
      waybill("w5", "Ningbo", 12),
    ];
    const input = { capacity: { maxWeightKg: 10 }, waybills };
    const forward = planConsolidation(input);
    const reversed = planConsolidation({ ...input, waybills: [...waybills].reverse() });
    expect(reversed).toEqual(forward);
    expect(forward.unassigned).toEqual([{ waybillNo: "w5", reason: "capacity" }]);
  });
});
