import { describe, expect, it } from "vitest";
import { podDisplayTime } from "./pod-time.ts";

describe("podDisplayTime", () => {
  it("prefers the capture timestamp when present", () => {
    expect(
      podDisplayTime({
        capturedAt: "2026-12-15T09:00:00.000Z",
        createdAt: "2026-12-15T08:00:00.000Z",
      }),
    ).toBe("2026-12-15T09:00:00.000Z");
  });

  it("falls back to createdAt when capturedAt is missing", () => {
    expect(
      podDisplayTime({
        capturedAt: null,
        createdAt: "2026-12-15T08:00:00.000Z",
      }),
    ).toBe("2026-12-15T08:00:00.000Z");
  });
});
