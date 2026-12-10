import type { ChangeRequest } from "@logistics/api-client";

export const CHANGE_REQUEST_STATUSES: readonly ChangeRequest["status"][] = [
  "PENDING",
  "APPROVED",
  "REJECTED",
];

export type ChangeRequestStatusFilter = "all" | ChangeRequest["status"];
export const CHANGE_REQUEST_FILTERS: readonly ChangeRequestStatusFilter[] = [
  "all",
  ...CHANGE_REQUEST_STATUSES,
];

/** Matches the backend limit for the optional rejection note. */
export const REJECT_NOTE_MAX = 2000;

export function canReviewChangeRequest(
  request: Pick<ChangeRequest, "status">,
): boolean {
  return request.status === "PENDING";
}

export type ChangeRequestChipColor = "warning" | "success" | "error";

export function changeRequestStatusColor(status: ChangeRequest["status"]): ChangeRequestChipColor {
  if (status === "PENDING") return "warning";
  if (status === "APPROVED") return "success";
  return "error";
}

export function listChangeRequestsQuery(
  status: ChangeRequestStatusFilter,
): { status?: string } {
  return status === "all" ? {} : { status };
}

export interface ChangeEntry {
  key: string;
  value: string;
}

/** Renders a proposed field value; objects fall back to compact JSON. */
export function formatChangeValue(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function changeEntries(changes: Record<string, unknown>): ChangeEntry[] {
  return Object.entries(changes).map(([key, value]) => ({
    key,
    value: formatChangeValue(value),
  }));
}

export interface RejectNoteValidation {
  valid: boolean;
  input: { note: string | null } | null;
}

/** Empty notes become null so the backend clears review_note. */
export function buildRejectNoteInput(note: string): RejectNoteValidation {
  const text = note.trim();
  if (text.length > REJECT_NOTE_MAX) return { valid: false, input: null };
  return { valid: true, input: { note: text === "" ? null : text } };
}

export interface EscapeLikeEvent {
  key: string;
  isComposing?: boolean;
  keyCode?: number;
}

/**
 * Escape closes the reject dialog, except while a reject request is running or
 * the user is composing with an IME (keyCode 229).
 */
export function isEscapeDismiss(event: EscapeLikeEvent, pending: boolean): boolean {
  if (pending) return false;
  if (event.isComposing || event.keyCode === 229) return false;
  return event.key === "Escape";
}

/** Runs the close callback when Escape should dismiss the dialog. */
export function handleRejectEscape(
  event: EscapeLikeEvent,
  pending: boolean,
  onClose: () => void,
): boolean {
  if (!isEscapeDismiss(event, pending)) return false;
  onClose();
  return true;
}

/** Cancel, Escape and backdrop clicks share the pending guard. */
export function shouldCloseRejectDialog(reason: string, pending: boolean): boolean {
  if (pending) return false;
  return reason === "escapeKeyDown" || reason === "backdropClick" || reason === "cancel";
}

/** Prefers a resolvable username over the raw user id. */
export function userLabel(
  userId: string | null,
  usernames: ReadonlyMap<string, string>,
): string {
  if (!userId) return "-";
  return usernames.get(userId) ?? userId;
}
