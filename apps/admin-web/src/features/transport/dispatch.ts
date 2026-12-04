import type { DispatchMessage } from "@logistics/api-client";

export const DISPATCH_MESSAGE_MAX = 1000;

export type DispatchMessageDraftError = "required" | "tooLong";

export function normalizeDispatchMessage(value: string): string {
  return value.trim();
}

export function validateDispatchMessage(value: string): DispatchMessageDraftError | null {
  const body = normalizeDispatchMessage(value);
  if (!body) return "required";
  if (body.length > DISPATCH_MESSAGE_MAX) return "tooLong";
  return null;
}

function timestampOf(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Oldest first, with the id as a stable tie-breaker. */
export function sortDispatchMessages(
  messages: readonly DispatchMessage[],
): DispatchMessage[] {
  return [...messages].sort((left, right) => {
    const byTime = timestampOf(left.createdAt) - timestampOf(right.createdAt);
    return byTime !== 0 ? byTime : left.id.localeCompare(right.id);
  });
}
