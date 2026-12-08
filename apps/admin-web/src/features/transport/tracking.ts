import {
  TrackingEventStatusSchema,
  type CreateTrackingEventInput,
  type TrackingEvent,
  type TrackingEventStatus,
} from "@logistics/contracts";

/** Statuses accepted by the tracking API, taken from the shared contract. */
export const TRACKING_EVENT_STATUSES: readonly TrackingEventStatus[] = TrackingEventStatusSchema.options;

export interface TrackingEventDraft {
  waybillNo: string;
  status: string;
  location: string;
  note: string;
}

export type TrackingDraftError = "waybillNoRequired" | "statusRequired";

export function isTrackingEventStatus(value: string): value is TrackingEventStatus {
  return (TRACKING_EVENT_STATUSES as readonly string[]).includes(value);
}

export function validateTrackingDraft(draft: TrackingEventDraft): TrackingDraftError | null {
  if (!draft.waybillNo.trim()) return "waybillNoRequired";
  if (!isTrackingEventStatus(draft.status)) return "statusRequired";
  return null;
}

/**
 * Converts a form draft into the API payload. Blank optional fields are omitted
 * instead of being sent as empty strings, and unknown statuses are rejected.
 */
export function toTrackingEventInput(draft: TrackingEventDraft): CreateTrackingEventInput | null {
  if (validateTrackingDraft(draft) !== null) return null;
  const location = draft.location.trim();
  const note = draft.note.trim();
  const input: CreateTrackingEventInput = {
    waybillNo: draft.waybillNo.trim(),
    status: draft.status as TrackingEventStatus,
  };
  if (location) input.location = location;
  if (note) input.note = note;
  return input;
}

function timestampOf(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Newest event first, with the id as a stable tie-breaker for events that share
 * a timestamp. The API already sorts this way; sorting again keeps the UI
 * correct after an optimistic refresh.
 */
export function sortTrackingEventsDesc(events: readonly TrackingEvent[]): TrackingEvent[] {
  return [...events].sort((left, right) => {
    const byTime = timestampOf(right.occurredAt) - timestampOf(left.occurredAt);
    if (byTime !== 0) return byTime;
    return right.id.localeCompare(left.id);
  });
}
