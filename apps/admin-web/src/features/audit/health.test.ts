import { describe, expect, it } from "vitest";
import { durationParts, splitBytes } from "./health.ts";

describe("splitBytes", () => {
  it("splits bytes into readable units", () => {
    expect(splitBytes(0)).toEqual({ value: 0, unit: "B" });
    expect(splitBytes(1024)).toEqual({ value: 1, unit: "KiB" });
    expect(splitBytes(1536)).toEqual({ value: 1.5, unit: "KiB" });
    expect(splitBytes(1024 * 1024)).toEqual({ value: 1, unit: "MiB" });
  });

  it("handles invalid values", () => {
    expect(splitBytes(Number.NaN)).toEqual({ value: 0, unit: "B" });
    expect(splitBytes(-1)).toEqual({ value: 0, unit: "B" });
  });
});

describe("durationParts", () => {
  it("splits seconds into days, hours and minutes", () => {
    expect(durationParts(0)).toEqual({ days: 0, hours: 0, minutes: 0 });
    expect(durationParts(90061)).toEqual({ days: 1, hours: 1, minutes: 1 });
    expect(durationParts(Number.NaN)).toEqual({ days: 0, hours: 0, minutes: 0 });
  });
});
