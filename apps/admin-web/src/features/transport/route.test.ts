import { describe, expect, it } from "vitest";
import type { TrackingEvent } from "@logistics/contracts";
import { routeCoordinates } from "./route.ts";

function event(id: string, occurredAt: string, latitude?: number | null, longitude?: number | null): TrackingEvent {
  return {
    id,
    waybillNo: "WB-1",
    status: "IN_TRANSIT",
    location: null,
    note: null,
    occurredAt,
    latitude,
    longitude,
  };
}

describe("routeCoordinates", () => {
  it("keeps coordinate events and orders them oldest first", () => {
    expect(
      routeCoordinates([
        event("b", "2026-12-09T10:00:00.000Z", 31.2, 121.5),
        event("a", "2026-12-08T10:00:00.000Z", 30.1, 120.2),
      ]).map((point) => [point.latitude, point.longitude]),
    ).toEqual([
      [30.1, 120.2],
      [31.2, 121.5],
    ]);
  });

  it("drops events without both coordinates", () => {
    expect(
      routeCoordinates([
        event("a", "2026-12-08T10:00:00.000Z", 30.1, null),
        event("b", "2026-12-09T10:00:00.000Z"),
        event("c", "2026-12-10T10:00:00.000Z", 31.2, 121.5),
      ]),
    ).toHaveLength(1);
  });

  it("drops out-of-range and non-finite coordinates", () => {
    expect(
      routeCoordinates([
        event("a", "2026-12-08T10:00:00.000Z", 91, 121.5),
        event("b", "2026-12-09T10:00:00.000Z", 30.1, Number.NaN),
        event("c", "2026-12-10T10:00:00.000Z", 30.1, 120.2),
      ]),
    ).toHaveLength(1);
  });

  it("returns an empty list when no event has coordinates", () => {
    expect(routeCoordinates([event("a", "2026-12-08T10:00:00.000Z")])).toEqual([]);
  });
});
