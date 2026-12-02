import { ApiError, type Principal } from "@logistics/api-client";

export class DriverRoleError extends Error {
  constructor() {
    super("driver role required");
    this.name = "DriverRoleError";
  }
}

export function hasDriverRole(principal: Pick<Principal, "roles">): boolean {
  return principal.roles.includes("driver");
}

/** Localized login failure key for the driver portal. */
export function loginErrorKey(error: unknown): string {
  if (error instanceof DriverRoleError) return "auth.driverRoleRequired";
  if (error instanceof ApiError && error.status === 403) return "auth.tooManyAttempts";
  return "auth.loginFailed";
}
