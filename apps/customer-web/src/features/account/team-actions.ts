import type { CustomerTeamUser } from "@logistics/api-client";

export interface TeamUserActions {
  makeAdmin: boolean;
  removeAdmin: boolean;
  activate: boolean;
  deactivate: boolean;
  removeAdminBlocked: "lastAdmin" | null;
  deactivateBlocked: "self" | "lastAdmin" | null;
}

/**
 * Which row actions are allowed. Mirrors the API guards: the last active
 * administrator cannot lose the role or be deactivated, and the current user
 * cannot deactivate their own account.
 */
export function teamUserActions(
  user: CustomerTeamUser,
  users: readonly CustomerTeamUser[],
  currentUserId: string,
): TeamUserActions {
  const activeAdmins = users.filter((entry) => entry.active && entry.customerAdmin).length;
  const lastActiveAdmin = user.active && user.customerAdmin && activeAdmins <= 1;
  const removeAdminBlocked = user.customerAdmin && lastActiveAdmin ? "lastAdmin" : null;
  const deactivateBlocked = !user.active
    ? null
    : lastActiveAdmin
      ? "lastAdmin"
      : user.id === currentUserId
        ? "self"
        : null;
  return {
    makeAdmin: !user.customerAdmin,
    removeAdmin: user.customerAdmin && removeAdminBlocked === null,
    activate: !user.active,
    deactivate: user.active && deactivateBlocked === null,
    removeAdminBlocked,
    deactivateBlocked,
  };
}
