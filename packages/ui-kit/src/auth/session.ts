import { ApiError, type Principal } from "@logistics/api-client";
import type { PrincipalValidator } from "./validators.ts";

const SESSION_BOOTSTRAP_ACTIONS: ReadonlySet<string> = new Set([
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

interface BootstrapResult {
  principal: Principal | null;
  clearSession: boolean;
  persistPrincipal: boolean;
}

/**
 * Resolves the signed-in principal after a reload. A network failure keeps the
 * cached principal so offline visitors stay on the current page; 401/403 and a
 * rejected principal clear the session.
 */
export async function resolveBootstrapPrincipal(options: {
  cachedPrincipal: Principal | null;
  loadPrincipal: () => Promise<Principal>;
  validatePrincipal: PrincipalValidator;
}): Promise<BootstrapResult> {
  try {
    const principal = await options.loadPrincipal();
    if (!options.validatePrincipal(principal)) {
      return { principal: null, clearSession: true, persistPrincipal: false };
    }
    return { principal, clearSession: false, persistPrincipal: true };
  } catch (error) {
    if (shouldClearSessionOnAuthError(error)) {
      return { principal: null, clearSession: true, persistPrincipal: false };
    }
    const cached = options.cachedPrincipal;
    return {
      principal: cached && options.validatePrincipal(cached) ? cached : null,
      clearSession: false,
      persistPrincipal: false,
    };
  }
}
