import { ApiError, type Principal } from "@logistics/api-client";

export const PUBLIC_AUTH_PATHS = new Set(["/login"]);

export function isPublicAuthPath(pathname: string): boolean {
  return PUBLIC_AUTH_PATHS.has(pathname);
}

/** Only an expired or forbidden session should be cleared; network/5xx keep it. */
export function shouldClearSessionOnAuthError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}

/** A protected URL without a principal must be sent to /login. */
export function shouldRedirectToLogin(
  ready: boolean,
  principal: Principal | null,
  pathname: string,
): boolean {
  return ready && principal === null && !isPublicAuthPath(pathname);
}
