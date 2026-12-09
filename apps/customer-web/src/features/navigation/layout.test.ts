import { describe, expect, it } from "vitest";
import { shouldUsePublicLayout } from "./layout.ts";

describe("shouldUsePublicLayout", () => {
  it("keeps anonymous visitors on the public tracking layout", () => {
    expect(shouldUsePublicLayout("/track", false)).toBe(true);
    expect(shouldUsePublicLayout("/track/WB-2026-000001", false)).toBe(true);
  });

  it("keeps the portal shell for signed-in users, including tracking", () => {
    expect(shouldUsePublicLayout("/track", true)).toBe(false);
    expect(shouldUsePublicLayout("/track/WB-2026-000001", true)).toBe(false);
    expect(shouldUsePublicLayout("/orders", true)).toBe(false);
  });
});
