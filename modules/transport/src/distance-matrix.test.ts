import { describe, expect, it } from "vitest";
import { DistanceMatrixInputSchema, distanceMatrix } from "./distance-matrix.ts";

function point(id: string, latitude: number, longitude: number) {
  return { id, latitude, longitude };
}

describe("DistanceMatrixInputSchema", () => {
  it("trims ids and accepts 2..50 points", () => {
    const parsed = DistanceMatrixInputSchema.parse({
      points: [point(" a ", 31.23, 121.47), point("b", 39.9, 116.4)],
    });
    expect(parsed.points.map((item) => item.id)).toEqual(["a", "b"]);
    const fifty = Array.from({ length: 50 }, (_, index) => point(`p${index}`, 0, index));
    expect(DistanceMatrixInputSchema.safeParse({ points: fifty }).success).toBe(true);
  });

  it("rejects fewer than 2 or more than 50 points", () => {
    expect(DistanceMatrixInputSchema.safeParse({ points: [point("a", 0, 0)] }).success).toBe(false);
    const fiftyOne = Array.from({ length: 51 }, (_, index) => point(`p${index}`, 0, index));
    expect(DistanceMatrixInputSchema.safeParse({ points: fiftyOne }).success).toBe(false);
    expect(DistanceMatrixInputSchema.safeParse({ points: [] }).success).toBe(false);
  });

  it("rejects duplicated or blank ids", () => {
    expect(
      DistanceMatrixInputSchema.safeParse({ points: [point("a", 0, 0), point("a", 1, 1)] }).success,
    ).toBe(false);
    expect(DistanceMatrixInputSchema.safeParse({ points: [point("  ", 0, 0), point("b", 1, 1)] }).success).toBe(false);
  });

  it("rejects out-of-range or non-finite coordinates", () => {
    for (const bad of [
      point("a", 90.0001, 0),
      point("a", -90.0001, 0),
      point("a", 0, 180.0001),
      point("a", 0, -180.0001),
      point("a", Number.POSITIVE_INFINITY, 0),
      point("a", 0, Number.NaN),
      { id: "a", latitude: "31", longitude: 121 },
    ]) {
      expect(
        DistanceMatrixInputSchema.safeParse({ points: [bad, point("b", 0, 0)] }).success,
      ).toBe(false);
    }
  });
});

describe("distanceMatrix", () => {
  const shanghai = point("shanghai", 31.2304, 121.4737);
  const beijing = point("beijing", 39.9042, 116.4074);
  const ningbo = point("ningbo", 29.8683, 121.544);

  it("computes a symmetric matrix with a zero diagonal in input order", () => {
    const result = distanceMatrix([shanghai, beijing, ningbo]);
    expect(result.ids).toEqual(["shanghai", "beijing", "ningbo"]);
    expect(result.km).toHaveLength(3);
    result.km.forEach((row, i) => {
      expect(row).toHaveLength(3);
      expect(row[i]).toBe(0);
    });
    expect(result.km[0]![1]).toBe(result.km[1]![0]);
    expect(result.km[0]![2]).toBe(result.km[2]![0]);
    expect(result.km[1]![2]).toBe(result.km[2]![1]);
    expect(result.km[0]![1]).toBeGreaterThan(0);
  });

  it("matches the known Shanghai to Beijing distance rounded to 3 decimals", () => {
    const result = distanceMatrix([shanghai, beijing]);
    expect(result.km[0]![1]).toBeCloseTo(1067.312, 3);
    expect(result.km[0]![1]).toBeGreaterThan(1000);
    expect(result.km[0]![1]).toBeLessThan(1100);
  });

  it("returns 0 between identical coordinates with different ids", () => {
    const result = distanceMatrix([point("a", 31.2304, 121.4737), point("b", 31.2304, 121.4737)]);
    expect(result.km).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it("rounds every entry to at most 3 decimals", () => {
    const result = distanceMatrix([shanghai, beijing, ningbo]);
    for (const row of result.km) {
      for (const value of row) {
        expect(Math.round(value * 1000) / 1000).toBe(value);
      }
    }
  });

  it("is deterministic for the same input", () => {
    const points = [shanghai, beijing, ningbo];
    expect(distanceMatrix(points)).toEqual(distanceMatrix(points));
  });

  it("handles the maximum of 50 points", () => {
    const many = Array.from({ length: 50 }, (_, index) => point(`p${index}`, (index % 10) * 5, index));
    const result = distanceMatrix(many);
    expect(result.ids).toHaveLength(50);
    expect(result.km).toHaveLength(50);
    expect(result.km[0]![49]).toBe(result.km[49]![0]);
  });
});
