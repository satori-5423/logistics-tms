import { ApiError } from "@logistics/api-client";

const TRANSIENT_4XX = new Set([408, 429]);

/** Network failures, timeouts, throttling and 5xx should be retried later. */
export function shouldEnqueueError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  if (error.status >= 500) return true;
  return TRANSIENT_4XX.has(error.status);
}

/** Other 4xx responses are permanent failures that must not enter the queue. */
export function isPermanentQueueError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    !TRANSIENT_4XX.has(error.status)
  );
}

export function queueErrorLabel(error: unknown): string {
  if (error instanceof ApiError) return `${error.status} ${error.code}`;
  if (error instanceof Error) return error.name || "network";
  return "network";
}
