import type { Principal } from "@logistics/api-client";
import { createAuthCore, isInternalPrincipal as sharedIsInternalPrincipal } from "@logistics/ui-kit";

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://127.0.0.1:18082";

export {
  isPublicAuthPath,
  shouldClearSessionOnAuthError,
  shouldRedirectToLogin,
} from "@logistics/ui-kit";

export class InternalAccessDeniedError extends Error {
  constructor() {
    super("INTERNAL_ACCESS_DENIED");
    this.name = "InternalAccessDeniedError";
  }
}

/** The internal console is for staff roles only; customer portal accounts are rejected. */
export function isInternalPrincipal(principal: Principal): boolean {
  return sharedIsInternalPrincipal(principal);
}

export const adminAuth = createAuthCore({
  storagePrefix: "logistics.admin",
  apiBaseUrl: API_URL,
  validatePrincipal: isInternalPrincipal,
  createInvalidPrincipalError: () => new InternalAccessDeniedError(),
});

export const AuthProvider = adminAuth.AuthProvider;
export const useAuth = adminAuth.useAuth;
export const readStoredSession = adminAuth.readStoredSession;

export function hasPermission(principal: Principal | null, permission: string): boolean {
  return principal?.permissions.includes(permission) ?? false;
}
