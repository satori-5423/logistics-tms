import type { OrderTimelineEntry } from "@logistics/api-client";

function timeOf(entry: OrderTimelineEntry): number {
  const parsed = Date.parse(entry.createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Timeline entries must read oldest first. The API already returns them in
 * revision order, but sorting keeps the UI correct if that ever changes.
 */
export function sortTimeline(entries: readonly OrderTimelineEntry[]): OrderTimelineEntry[] {
  return [...entries].sort((left, right) => {
    const byTime = timeOf(left) - timeOf(right);
    if (byTime !== 0) return byTime;
    if (left.type !== right.type) return left.type === "CREATED" ? -1 : 1;
    return (left.revision ?? 0) - (right.revision ?? 0);
  });
}
