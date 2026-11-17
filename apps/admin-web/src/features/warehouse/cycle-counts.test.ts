import { describe, expect, it } from "vitest";
import {
  canApproveCount,
  canCancelCount,
  canEditCount,
  canSubmitCount,
  differenceLabel,
} from "./cycle-counts.ts";

const base = { status: "COUNTING" as const, lineCount: 3, countedLines: 1 };

describe("cycle count rules", () => {
  it("allows editing only in DRAFT and COUNTING", () => {
    expect(canEditCount({ status: "DRAFT" })).toBe(true);
    expect(canEditCount({ status: "COUNTING" })).toBe(true);
    expect(canEditCount({ status: "REVIEW" })).toBe(false);
    expect(canEditCount({ status: "COMPLETED" })).toBe(false);
    expect(canEditCount({ status: "CANCELLED" })).toBe(false);
  });

  it("submits only a counting run whose lines are all counted", () => {
    expect(canSubmitCount({ ...base, countedLines: 3 })).toBe(true);
    expect(canSubmitCount({ ...base, countedLines: 2 })).toBe(false);
    expect(canSubmitCount({ ...base, status: "DRAFT", countedLines: 3 })).toBe(false);
    expect(canSubmitCount({ ...base, lineCount: 0, countedLines: 0 })).toBe(false);
  });

  it("approves only REVIEW counts", () => {
    expect(canApproveCount({ status: "REVIEW" })).toBe(true);
    expect(canApproveCount({ status: "COUNTING" })).toBe(false);
    expect(canApproveCount({ status: "COMPLETED" })).toBe(false);
  });

  it("cancels anything that is not completed or cancelled", () => {
    expect(canCancelCount({ status: "DRAFT" })).toBe(true);
    expect(canCancelCount({ status: "REVIEW" })).toBe(true);
    expect(canCancelCount({ status: "COMPLETED" })).toBe(false);
    expect(canCancelCount({ status: "CANCELLED" })).toBe(false);
  });

  it("formats the difference with a sign for surplus", () => {
    expect(differenceLabel(5, 8)).toBe("+3");
    expect(differenceLabel(5, 2)).toBe("-3");
    expect(differenceLabel(5, 5)).toBe("0");
  });
});
