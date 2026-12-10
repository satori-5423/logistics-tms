import type { PlatformUser } from "@logistics/api-client";

/** Roles the settings panel may assign; customer/partner roles are preserved. */
export const EDITABLE_ROLES = ["staff", "warehouse", "finance", "admin"] as const;
export type EditableRole = (typeof EDITABLE_ROLES)[number];

export function isEditableRole(role: string): role is EditableRole {
  return (EDITABLE_ROLES as readonly string[]).includes(role);
}

/** Keeps roles the editor does not manage (customer/partner) when saving. */
export function mergeUserRoles(
  selected: readonly string[],
  existing: readonly string[],
): string[] {
  const kept = existing.filter((role) => !isEditableRole(role));
  return [...new Set([...selected.filter(isEditableRole), ...kept])];
}

export function editableRolesOf(user: Pick<PlatformUser, "roles">): string[] {
  return user.roles.filter(isEditableRole);
}

export type UserStatusFilter = "all" | "active" | "pending";

export interface UserFilters {
  status: UserStatusFilter;
  q: string;
}

export function toUserListQuery(filters: UserFilters): { status?: string; q?: string } {
  const q = filters.q.trim();
  return {
    ...(filters.status === "all" ? {} : { status: filters.status }),
    ...(q ? { q } : {}),
  };
}

export function isCustomerBindValid(customerId: string): boolean {
  return customerId.trim() !== "";
}

/** Admins may not edit their own roles, which prevents locking themselves out. */
export function isSelfUser(
  user: Pick<PlatformUser, "id">,
  currentUserId: string | null | undefined,
): boolean {
  return Boolean(currentUserId) && user.id === currentUserId;
}

/** Only accounts that are (or were) customers can be bound to a customer record. */
export function canBindCustomer(
  user: Pick<PlatformUser, "roles" | "customerStatus">,
): boolean {
  return user.roles.includes("customer") || user.customerStatus !== "none";
}

/** i18n key for a role display name; unknown roles fall back to the raw code. */
export function roleLabelKey(role: string): string {
  return `settings.role.${role}`;
}
