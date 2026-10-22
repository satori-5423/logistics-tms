import { ApiError } from "@logistics/api-client";

/**
 * Permission failures need a localized "no permission" block instead of the raw
 * server message and must not fall back to an empty data table.
 */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.code === "FORBIDDEN";
}
