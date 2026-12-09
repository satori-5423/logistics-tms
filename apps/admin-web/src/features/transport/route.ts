import type { TrackingEvent } from "@logistics/contracts";
import type { RouteMapCoordinate } from "@logistics/ui-kit";

function timestampOf(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function coordinateOf(event: TrackingEvent): RouteMapCoordinate | null {
  const { latitude, longitude } = event;
  if (typeof latitude !== "number" || typeof longitude !== "number") return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90) return null;
  if (longitude < -180 || longitude > 180) return null;
  return {
    latitude,
    longitude,
    status: event.status,
    occurredAt: event.occurredAt,
  };
}

/** Tracking events with coordinates, ordered from oldest to newest. */
export function routeCoordinates(events: readonly TrackingEvent[]): RouteMapCoordinate[] {
  return events
    .flatMap((event) => {
      const point = coordinateOf(event);
      return point ? [point] : [];
    })
    .sort((left, right) => timestampOf(left.occurredAt) - timestampOf(right.occurredAt));
}
