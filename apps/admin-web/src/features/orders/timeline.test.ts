import { describe, expect, it } from "vitest";
import type { OrderTimelineEntry } from "@logistics/api-client";
import { sortTimeline } from "./timeline.ts";

function entry(overrides: Partial<OrderTimelineEntry>): OrderTimelineEntry {
  return {
    type: "REVISION",
    revision: 1,
    createdAt: "2026-12-12T00:00:00.000Z",
    actorUserId: null,
    status: "CREATED",
    lineCount: 1,
    waybillNo: null,
    ...overrides,
  };
}

describe("sortTimeline", () => {
  it("orders entries oldest first", () => {
    const sorted = sortTimeline([
      entry({ revision: 2, createdAt: "2026-12-12T03:00:00.000Z" }),
      entry({ type: "CREATED", revision: null, createdAt: "2026-12-12T01:00:00.000Z" }),
      entry({ revision: 1, createdAt: "2026-12-12T02:00:00.000Z" }),
    ]);
    expect(sorted.map((item) => item.type === "CREATED" ? "created" : `r${item.revision}`)).toEqual([
      "created",
      "r1",
      "r2",
    ]);
  });

  it("keeps the creation node first when timestamps match", () => {
    const sorted = sortTimeline([
      entry({ revision: 1 }),
      entry({ type: "CREATED", revision: null }),
    ]);
    expect(sorted[0]?.type).toBe("CREATED");
  });

  it("orders revisions ascending when timestamps match", () => {
    const sorted = sortTimeline([entry({ revision: 3 }), entry({ revision: 1 }), entry({ revision: 2 })]);
    expect(sorted.map((item) => item.revision)).toEqual([1, 2, 3]);
  });

  it("does not mutate the input", () => {
    const input = [entry({ revision: 2 }), entry({ revision: 1 })];
    sortTimeline(input);
    expect(input.map((item) => item.revision)).toEqual([2, 1]);
  });
});
