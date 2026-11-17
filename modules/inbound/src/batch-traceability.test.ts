import { describe, expect, it } from "vitest";
import type { TrackingEvent } from "@logistics/contracts";
import { BatchTraceParamSchema, normalizeTrackingEvents } from "./batch-traceability.ts";

function event(index: number): TrackingEvent {
  return {
    id: `event-${String(index).padStart(4, "0")}`,
    waybillNo: "WB-1",
    status: `S${index}`,
    location: null,
    note: null,
    occurredAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
  };
}

describe("BatchTraceParamSchema", () => {
  it("accepts and trims a batch", () => {
    expect(BatchTraceParamSchema.parse({ batch: "  RAW-1  " })).toEqual({ batch: "RAW-1" });
  });

  it("rejects empty and overlong batches", () => {
    expect(BatchTraceParamSchema.safeParse({ batch: "   " }).success).toBe(false);
    expect(BatchTraceParamSchema.safeParse({ batch: "B".repeat(65) }).success).toBe(false);
    expect(BatchTraceParamSchema.safeParse({}).success).toBe(false);
  });
});

describe("normalizeTrackingEvents", () => {
  it("sorts events chronologically and keeps the latest 200", () => {
    const input = Array.from({ length: 205 }, (_, index) => event(index)).reverse();
    const result = normalizeTrackingEvents(input);
    expect(result).toHaveLength(200);
    expect(result[0]?.status).toBe("S5");
    expect(result[199]?.status).toBe("S204");
    const times = result.map((entry) => Date.parse(entry.occurredAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("handles an empty list", () => {
    expect(normalizeTrackingEvents([])).toEqual([]);
  });
});
