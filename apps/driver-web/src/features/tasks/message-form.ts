import type { DispatchMessage } from "@logistics/api-client";

export const MESSAGE_MAX_LENGTH = 1000;

export type MessageProblem = "required" | "tooLong" | null;

export function messageProblem(value: string): MessageProblem {
  const trimmed = value.trim();
  if (trimmed.length === 0) return "required";
  if (trimmed.length > MESSAGE_MAX_LENGTH) return "tooLong";
  return null;
}

export function normalizeMessage(value: string): string {
  return value.trim();
}

/** Threads are stored ascending by creation time; sort defensively by time then id. */
export function sortMessages(items: readonly DispatchMessage[]): DispatchMessage[] {
  return [...items].sort(
    (left, right) =>
      new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime() ||
      left.id.localeCompare(right.id),
  );
}
