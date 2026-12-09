/**
 * The public tracking layout is only for anonymous visitors. Signed-in users
 * keep the portal shell (sidebar, user menu) while looking up a waybill.
 */
export function shouldUsePublicLayout(pathname: string, authenticated: boolean): boolean {
  return !authenticated && pathname.startsWith("/track");
}
