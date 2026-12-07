import { describe, expect, it } from "vitest";
import { reviewNotePayload } from "./driver-expenses.ts";

describe("reviewNotePayload", () => {
  it("trims a review note", () => {
    expect(reviewNotePayload("  missing receipt  ")).toBe("missing receipt");
  });

  it("turns an empty or blank note into null", () => {
    expect(reviewNotePayload("")).toBeNull();
    expect(reviewNotePayload("   ")).toBeNull();
  });
});
