/** Platform user endpoint returns at most this many rows per request. */
export const PENDING_ACCOUNT_LIMIT = 200;

/**
 * Query for the pending customer accounts view. The platform endpoint accepts
 * a status filter and a free-text search over username and email.
 */
export function toPendingUsersQuery(term: string): { status: string; q?: string } {
  const q = term.trim().slice(0, 200);
  return { status: "pending", ...(q ? { q } : {}) };
}

export function formatRoles(roles: readonly string[]): string {
  return roles.join(", ");
}
