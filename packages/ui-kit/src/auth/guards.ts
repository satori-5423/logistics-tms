import type { Principal } from "@logistics/api-client";

export const DEFAULT_PUBLIC_AUTH_PATHS = [
  "/login",
  "/forgot-password",
  "/reset-password",
] as const;

export type PublicAuthPaths = readonly string[] | ReadonlySet<string>;

function includesPath(paths: PublicAuthPaths, pathname: string): boolean {
  return "has" in paths ? paths.has(pathname) : paths.includes(pathname);
}

/** True for paths that are allowed to render an auth page while unauthenticated. */
export function isPublicAuthPath(
  pathname: string,
  publicPaths: PublicAuthPaths = DEFAULT_PUBLIC_AUTH_PATHS,
): boolean {
  return includesPath(publicPaths, pathname);
}

/** A protected URL without a principal must be sent to /login. */
export function shouldRedirectToLogin(
  ready: boolean,
  principal: Principal | null,
  pathname: string,
  publicPaths: PublicAuthPaths = DEFAULT_PUBLIC_AUTH_PATHS,
): boolean {
  return ready && principal === null && !isPublicAuthPath(pathname, publicPaths);
}
