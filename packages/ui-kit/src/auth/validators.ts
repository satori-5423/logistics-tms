import type { Principal } from "@logistics/api-client";

export type PrincipalValidator = (principal: Principal) => boolean;

/** Internal console accounts must hold at least one non-customer role. */
export function isInternalPrincipal(principal: Principal): boolean {
  return principal.roles.some((role) => role !== "customer");
}

/** Driver portal accounts must carry the driver role. */
export function isDriverPrincipal(principal: Principal): boolean {
  return principal.roles.includes("driver");
}

/** Customer portal accounts have no extra role requirement. */
export const allowAnyPrincipal: PrincipalValidator = () => true;
