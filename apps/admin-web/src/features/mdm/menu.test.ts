import { describe, expect, it } from "vitest";
import { menuTabTarget, nextMenuIndex } from "./menu.ts";

describe("nextMenuIndex", () => {
  it("moves forward and wraps to the first item", () => {
    expect(nextMenuIndex(0, 3, false)).toBe(1);
    expect(nextMenuIndex(2, 3, false)).toBe(0);
  });

  it("moves backward and wraps to the last item", () => {
    expect(nextMenuIndex(1, 3, true)).toBe(0);
    expect(nextMenuIndex(0, 3, true)).toBe(2);
  });

  it("starts at the first or last item when focus is outside", () => {
    expect(nextMenuIndex(-1, 3, false)).toBe(0);
    expect(nextMenuIndex(-1, 3, true)).toBe(2);
  });

  it("returns -1 for an empty menu", () => {
    expect(nextMenuIndex(0, 0, false)).toBe(-1);
  });
});

describe("menuTabTarget", () => {
  it("keeps Tab inside the menu and wraps both ways", () => {
    expect(menuTabTarget("Tab", false, 0, 2)).toBe(1);
    expect(menuTabTarget("Tab", false, 1, 2)).toBe(0);
    expect(menuTabTarget("Tab", true, 0, 2)).toBe(1);
  });

  it("ignores other keys", () => {
    expect(menuTabTarget("Enter", false, 0, 2)).toBeNull();
    expect(menuTabTarget("Escape", false, 0, 2)).toBeNull();
  });

  it("does nothing for an empty menu", () => {
    expect(menuTabTarget("Tab", false, -1, 0)).toBeNull();
  });
});
