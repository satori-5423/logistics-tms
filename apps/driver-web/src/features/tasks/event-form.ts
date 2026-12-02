import type { CreateTrackingEventInput, TrackingEventStatus } from "@logistics/contracts";

export const EVENT_STATUSES: readonly TrackingEventStatus[] = [
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "EXCEPTION",
];

export interface EventForm {
  status: TrackingEventStatus;
  location: string;
  note: string;
  occurredAt: string;
}

export type EventFormProblem = "occurredAt" | "location" | "note" | null;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Value for a datetime-local input in the browser's local timezone. */
export function localDateTimeValue(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function initialEventForm(now: Date = new Date()): EventForm {
  return { status: "IN_TRANSIT", location: "", note: "", occurredAt: localDateTimeValue(now) };
}

export function eventFormProblem(form: EventForm): EventFormProblem {
  if (!form.occurredAt || Number.isNaN(new Date(form.occurredAt).getTime())) return "occurredAt";
  if (form.location.trim().length > 200) return "location";
  if (form.note.trim().length > 1000) return "note";
  return null;
}

export function eventInput(form: EventForm): Omit<CreateTrackingEventInput, "waybillNo"> {
  return {
    status: form.status,
    location: form.location.trim() || undefined,
    note: form.note.trim() || undefined,
    occurredAt: new Date(form.occurredAt).toISOString(),
  };
}
