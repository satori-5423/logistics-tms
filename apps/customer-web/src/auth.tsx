import type { AuthCoreOptions } from "@logistics/ui-kit";
import { allowAnyPrincipal, createAuthCore } from "@logistics/ui-kit";

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://127.0.0.1:18082";

export const CUSTOMER_PUBLIC_AUTH_PATHS = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
] as const;

export const customerAuthOptions: AuthCoreOptions = {
  storagePrefix: "logistics.customer",
  apiBaseUrl: API_URL,
  validatePrincipal: allowAnyPrincipal,
  publicAuthPaths: CUSTOMER_PUBLIC_AUTH_PATHS,
};

export const customerAuth = createAuthCore(customerAuthOptions);

export const AuthProvider = customerAuth.AuthProvider;
export const useAuth = customerAuth.useAuth;
export const readStoredSession = customerAuth.readStoredSession;
export const isPublicAuthPath = customerAuth.isPublicAuthPath;
export const shouldRedirectToLogin = customerAuth.shouldRedirectToLogin;

export { shouldClearSessionOnAuthError } from "@logistics/ui-kit";
