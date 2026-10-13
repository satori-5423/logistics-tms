import { ApiError } from "@logistics/api-client";

/**
 * True when the API refused the request because of missing permissions.
 * The customer portal uses this to render a friendly notice instead of a raw
 * permission error, for example for accounts that are not bound yet.
 */
export function isForbiddenError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.code === "FORBIDDEN");
}
