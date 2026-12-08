import { describe, expect, it } from "vitest";
import type { TrackingEvent } from "@logistics/contracts";
import {
  TRACKING_EVENT_STATUSES,
  isTrackingEventStatus,
  sortTrackingEventsDesc,
  toTrackingEventInput,
  validateTrackingDraft,
  type TrackingEventDraft,
} from "./tracking.ts";

function event(id: string, occurredAt: string, status = "IN_TRANSIT"): TrackingEvent {
  return {
    id,
    waybillNo: "WB-1",
    status,
    location: null,
    note: null,
    occurredAt,
  };
}

function draft(overrides: Partial<TrackingEventDraft> = {}): TrackingEventDraft {
  return {
    waybillNo: " WB-1 ",
    status: "IN_TRANSIT",
    location: " ",
    note: " ",
    ...overrides,
  };
}

describe("TRACKING_EVENT_STATUSES", () => {
  it("matches the shared contract", () => {
    expect(TRACKING_EVENT_STATUSES).toEqual([
      "PICKED_UP",
      "IN_TRANSIT",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
      "EXCEPTION",
    ]);
  });
});

describe("isTrackingEventStatus", () => {
  it("accepts contract statuses and rejects anything else", () => {
    expect(isTrackingEventStatus("DELIVERED")).toBe(true);
    expect(isTrackingEventStatus("LOST")).toBe(false);
  });
});

describe("validateTrackingDraft", () => {
  it("requires a waybill number and a contract status", () => {
    expect(validateTrackingDraft(draft())).toBeNull();
    expect(validateTrackingDraft(draft({ waybillNo: "  " }))).toBe("waybillNoRequired");
    expect(validateTrackingDraft(draft({ status: "" }))).toBe("statusRequired");
    expect(validateTrackingDraft(draft({ status: "LOST" }))).toBe("statusRequired");
  });
});

describe("toTrackingEventInput", () => {
  it("trims text and omits blank optional fields", () => {
    expect(toTrackingEventInput(draft())).toEqual({
      waybillNo: "WB-1",
      status: "IN_TRANSIT",
    });
  });

  it("keeps location and note when provided", () => {
    expect(
      toTrackingEventInput(
        draft({ location: " Shanghai hub ", note: " Address corrected by phone. " }),
      ),
    ).toEqual({
      waybillNo: "WB-1",
      status: "IN_TRANSIT",
      location: "Shanghai hub",
      note: "Address corrected by phone.",
    });
  });

  it("returns null for invalid drafts", () => {
    expect(toTrackingEventInput(draft({ status: "LOST" }))).toBeNull();
  });
});

describe("sortTrackingEventsDesc", () => {
  it("returns a new array ordered newest first", () => {
    const input = [
      event("b", "2026-12-08T10:00:00.000Z"),
      event("a", "2026-12-09T10:00:00.000Z"),
      event("c", "2026-12-07T10:00:00.000Z"),
    ];
    const sorted = sortTrackingEventsDesc(input);

    expect(sorted.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(input.map((item) => item.id)).toEqual(["b", "a", "c"]);
  });

  it("uses the id as a deterministic tie-breaker", () => {
    const stamp = "2026-12-09T10:00:00.000Z";
    const sorted = sortTrackingEventsDesc([event("a", stamp), event("c", stamp), event("b", stamp)]);
    expect(sorted.map((item) => item.id)).toEqual(["c", "b", "a"]);
  });
});
