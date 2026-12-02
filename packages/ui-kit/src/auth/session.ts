import { ApiError } from "@logistics/api-client";

export const SESSION_BOOTSTRAP_ACTIONS: ReadonlySet<string> = new Set([
  "login",
  "register",
  "refresh",
  "logout",
  "requestPasswordReset",
  "confirmPasswordReset",
]);

/** Auth bootstrap endpoints must fail as-is instead of triggering a refresh retry. */
export function shouldRetrySessionBootstrap(path: readonly string[]): boolean {
  return !(path[0] === "auth" && SESSION_BOOTSTRAP_ACTIONS.has(path[1] ?? ""));
}

/** Only an expired or forbidden session should be cleared; network/5xx failures keep it. */
export function shouldClearSessionOnAuthError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}
