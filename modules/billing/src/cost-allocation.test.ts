import { describe, expect, it } from "vitest";
import { allocateCost, type AllocationLineInput } from "./cost-allocation.ts";

function line(
  id: string,
  weightKg: number,
  volumeM3: number,
  pieces: number,
): AllocationLineInput {
  return { id, weightKg, volumeM3, pieces };
}

describe("allocateCost", () => {
  it("splits by weight", () => {
    const result = allocateCost(1000, "WEIGHT", [
      line("a", 10, 1, 1),
      line("b", 30, 1, 1),
      line("c", 60, 1, 1),
    ]);
    expect(result.rows.map((row) => row.amount)).toEqual([100, 300, 600]);
    expect(result.totalWeight).toBe(100);
    expect(result.remainderUnits).toBe(0);
  });

  it("splits by volume", () => {
    const result = allocateCost(500, "VOLUME", [
      line("a", 99, 0.5, 10),
      line("b", 99, 1.5, 10),
      line("c", 99, 2, 10),
    ]);
    expect(result.rows.map((row) => row.amount)).toEqual([63, 187, 250]);
  });

  it("splits by piece count", () => {
    const result = allocateCost(300, "PIECE", [
      line("a", 1, 1, 1),
      line("b", 1, 1, 2),
      line("c", 1, 1, 3),
    ]);
    expect(result.rows.map((row) => row.amount)).toEqual([50, 100, 150]);
  });

  it("hands remainder units to the largest remainders and sums to the total", () => {
    const result = allocateCost(100, "WEIGHT", [
      line("a", 1, 0, 0),
      line("b", 1, 0, 0),
      line("c", 1, 0, 0),
    ]);
    expect(result.rows.map((row) => row.amount)).toEqual([34, 33, 33]);
    expect(result.remainderUnits).toBe(1);
    expect(result.rows.reduce((sum, row) => sum + row.amount, 0)).toBe(100);
  });

  it("breaks equal remainders by input order", () => {
    const result = allocateCost(10, "PIECE", [
      line("a", 0, 0, 1),
      line("b", 0, 0, 1),
      line("c", 0, 0, 1),
    ]);
    expect(result.rows.map((row) => row.amount)).toEqual([4, 3, 3]);
  });

  it("keeps zero-weight lines at zero", () => {
    const result = allocateCost(10, "WEIGHT", [
      line("a", 1, 0, 0),
      line("b", 1, 0, 0),
      line("c", 0, 0, 0),
    ]);
    expect(result.rows.map((row) => row.amount)).toEqual([5, 5, 0]);
    expect(result.totalWeight).toBe(2);
  });

  it("returns zeros when the total is zero", () => {
    const result = allocateCost(0, "WEIGHT", [
      line("a", 1, 1, 1),
      line("b", 2, 2, 2),
    ]);
    expect(result.rows.map((row) => row.amount)).toEqual([0, 0]);
    expect(result.remainderUnits).toBe(0);
  });

  it("rejects all-zero weights", () => {
    expect(() =>
      allocateCost(100, "VOLUME", [line("a", 5, 0, 2), line("b", 5, 0, 2)]),
    ).toThrow(RangeError);
  });

  it("rejects invalid amounts and metrics", () => {
    expect(() => allocateCost(-1, "WEIGHT", [line("a", 1, 1, 1)])).toThrow(RangeError);
    expect(() => allocateCost(1.5, "WEIGHT", [line("a", 1, 1, 1)])).toThrow(RangeError);
    expect(() => allocateCost(100, "WEIGHT", [])).toThrow(RangeError);
    expect(() => allocateCost(100, "WEIGHT", [line("a", -1, 1, 1)])).toThrow(RangeError);
    expect(() =>
      allocateCost(100, "PIECE", [line("a", 1, 1, Number.POSITIVE_INFINITY)]),
    ).toThrow(RangeError);
  });
});
