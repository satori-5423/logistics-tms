import { ApiError } from "@logistics/api-client";

/**
 * Throttled sign-in attempts come back as 403; every other failure stays the
 * generic credential error so we never leak whether a username exists.
 */
export function loginErrorKey(error: unknown): string {
  return error instanceof ApiError && error.status === 403 ? "auth.tooManyAttempts" : "auth.loginFailed";
}
