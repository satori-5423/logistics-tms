import { describe, expect, it } from "vitest";
import { sortByCreatedAtDesc, unreadCount } from "./inbox.ts";

const items = [
  { id: "old", createdAt: "2026-12-10T00:00:00.000Z", readAt: "2026-12-10T01:00:00.000Z" },
  { id: "new", createdAt: "2026-12-12T00:00:00.000Z", readAt: null },
  { id: "middle", createdAt: "2026-12-11T00:00:00.000Z", readAt: null },
];

describe("sortByCreatedAtDesc", () => {
  it("orders notifications newest first without mutating the input", () => {
    const sorted = sortByCreatedAtDesc(items);
    expect(sorted.map((item) => item.id)).toEqual(["new", "middle", "old"]);
    expect(items.map((item) => item.id)).toEqual(["old", "new", "middle"]);
  });
});

describe("unreadCount", () => {
  it("counts notifications without a read timestamp", () => {
    expect(unreadCount(items)).toBe(2);
    expect(unreadCount([])).toBe(0);
    expect(unreadCount([{ readAt: "2026-12-12T00:00:00.000Z" }])).toBe(0);
  });
});
