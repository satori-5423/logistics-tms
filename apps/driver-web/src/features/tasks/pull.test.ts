import { describe, expect, it } from "vitest";
import { shouldRefresh } from "./pull.ts";

describe("shouldRefresh", () => {
  it("requires the page to be at the top", () => {
    expect(shouldRefresh(120, 0, 100)).toBe(false);
    expect(shouldRefresh(-1, 0, 100)).toBe(true);
  });

  it("requires a long downward pull", () => {
    expect(shouldRefresh(0, 100, 160)).toBe(false);
    expect(shouldRefresh(0, 100, 180)).toBe(true);
  });

  it("ignores upward gestures", () => {
    expect(shouldRefresh(0, 200, 100)).toBe(false);
  });
});
