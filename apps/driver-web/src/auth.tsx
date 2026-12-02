import type { AuthCoreOptions } from "@logistics/ui-kit";
import { createAuthCore, isDriverPrincipal } from "@logistics/ui-kit";
import { DriverRoleError } from "./features/auth/driver.ts";

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://127.0.0.1:18082";

export const DRIVER_PUBLIC_AUTH_PATHS = ["/login"] as const;

export const driverAuthOptions: AuthCoreOptions = {
  storagePrefix: "logistics.driver",
  apiBaseUrl: API_URL,
  validatePrincipal: isDriverPrincipal,
  createInvalidPrincipalError: () => new DriverRoleError(),
  publicAuthPaths: DRIVER_PUBLIC_AUTH_PATHS,
};

export const driverAuth = createAuthCore(driverAuthOptions);

export const AuthProvider = driverAuth.AuthProvider;
export const useAuth = driverAuth.useAuth;
export const readStoredSession = driverAuth.readStoredSession;
export const isPublicAuthPath = driverAuth.isPublicAuthPath;
export const shouldRedirectToLogin = driverAuth.shouldRedirectToLogin;

export { shouldClearSessionOnAuthError } from "@logistics/ui-kit";
