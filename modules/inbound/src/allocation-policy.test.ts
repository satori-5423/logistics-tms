import { describe, expect, it } from "vitest";
import {
  allocatedQuantity,
  compareLotsForAllocation,
  compareLotsForStrategy,
  planAllocation,
  type AllocatableLot,
} from "./allocation-policy.ts";

function lot(id: string, expiryDate: string | null, receivedAt: number, available: number): AllocatableLot {
  return { id, expiryDate, receivedAt, available };
}

describe("compareLotsForAllocation", () => {
  it("puts the earliest expiry first", () => {
    expect(compareLotsForAllocation(lot("a", "2026-01-31", 2, 1), lot("b", "2026-06-30", 1, 1))).toBeLessThan(0);
    expect(compareLotsForAllocation(lot("b", "2026-06-30", 1, 1), lot("a", "2026-01-31", 2, 1))).toBeGreaterThan(0);
  });

  it("puts lots without an expiry date last", () => {
    expect(compareLotsForAllocation(lot("a", "2027-01-01", 1, 1), lot("b", null, 0, 1))).toBeLessThan(0);
    expect(compareLotsForAllocation(lot("a", null, 0, 1), lot("b", "2027-01-01", 1, 1))).toBeGreaterThan(0);
  });

  it("breaks expiry ties by receipt time", () => {
    expect(compareLotsForAllocation(lot("a", "2026-01-31", 100, 1), lot("b", "2026-01-31", 200, 1))).toBeLessThan(0);
  });

  it("breaks full ties by lot id", () => {
    expect(compareLotsForAllocation(lot("a", "2026-01-31", 100, 1), lot("b", "2026-01-31", 100, 1))).toBeLessThan(0);
    expect(compareLotsForAllocation(lot("a", "2026-01-31", 100, 1), lot("a", "2026-01-31", 100, 1))).toBe(0);
  });
});

describe("planAllocation", () => {
  it("splits the request across lots in FEFO order", () => {
    const picks = planAllocation(
      [lot("late", "2026-06-30", 1, 10), lot("early", "2026-01-31", 2, 3), lot("never", null, 3, 5)],
      5,
    );
    expect(picks).toEqual([
      { lotId: "early", quantity: 3 },
      { lotId: "late", quantity: 2 },
    ]);
  });

  it("never takes more than a lot has available", () => {
    expect(planAllocation([lot("a", "2026-01-31", 1, 2)], 5)).toEqual([{ lotId: "a", quantity: 2 }]);
  });

  it("ignores lots with no availability", () => {
    const picks = planAllocation([lot("empty", "2026-01-01", 1, 0), lot("full", "2026-02-01", 2, 4)], 2);
    expect(picks).toEqual([{ lotId: "full", quantity: 2 }]);
  });

  it("returns no picks for a non-positive request", () => {
    expect(planAllocation([lot("a", "2026-01-31", 1, 5)], 0)).toEqual([]);
    expect(planAllocation([lot("a", "2026-01-31", 1, 5)], -3)).toEqual([]);
  });

  it("does not mutate the input lots", () => {
    const lots = [lot("late", "2026-06-30", 1, 10), lot("early", "2026-01-31", 2, 3)];
    planAllocation(lots, 4);
    expect(lots.map((entry) => entry.id)).toEqual(["late", "early"]);
  });
});

describe("compareLotsForStrategy", () => {
  const lateReceiptEarlyExpiry = lot("a", "2026-01-31", 200, 1);
  const earlyReceiptLateExpiry = lot("b", "2027-01-31", 100, 1);

  it("uses expiry first for FEFO", () => {
    expect(compareLotsForStrategy("FEFO")(lateReceiptEarlyExpiry, earlyReceiptLateExpiry)).toBeLessThan(0);
  });

  it("uses receipt time for FIFO regardless of expiry", () => {
    expect(compareLotsForStrategy("FIFO")(earlyReceiptLateExpiry, lateReceiptEarlyExpiry)).toBeLessThan(0);
  });

  it("puts the latest receipt first for LIFO", () => {
    expect(compareLotsForStrategy("LIFO")(lateReceiptEarlyExpiry, earlyReceiptLateExpiry)).toBeLessThan(0);
  });

  it("breaks receipt ties by lot id for FIFO and LIFO", () => {
    const first = lot("a", "2026-01-31", 100, 1);
    const second = lot("b", "2027-01-31", 100, 1);
    expect(compareLotsForStrategy("FIFO")(first, second)).toBeLessThan(0);
    expect(compareLotsForStrategy("LIFO")(first, second)).toBeLessThan(0);
  });
});

describe("planAllocation with a strategy", () => {
  const lots = [
    lot("early", "2026-12-31", 100, 3),
    lot("near-expiry", "2026-06-30", 200, 2),
    lot("late", "2027-06-30", 300, 5),
  ];

  it("plans in FEFO order by default", () => {
    expect(planAllocation(lots, 4)).toEqual([
      { lotId: "near-expiry", quantity: 2 },
      { lotId: "early", quantity: 2 },
    ]);
  });

  it("plans in FIFO order when configured", () => {
    expect(planAllocation(lots, 4, "FIFO")).toEqual([
      { lotId: "early", quantity: 3 },
      { lotId: "near-expiry", quantity: 1 },
    ]);
  });

  it("plans in LIFO order when configured", () => {
    expect(planAllocation(lots, 4, "LIFO")).toEqual([{ lotId: "late", quantity: 4 }]);
  });
});

describe("allocatedQuantity", () => {
  it("sums the picks", () => {
    expect(allocatedQuantity([{ lotId: "a", quantity: 3 }, { lotId: "b", quantity: 2 }])).toBe(5);
    expect(allocatedQuantity([])).toBe(0);
  });
});
