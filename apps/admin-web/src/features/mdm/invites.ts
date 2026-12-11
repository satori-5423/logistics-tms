import type { QueryClient } from "@tanstack/react-query";
import type { UserInvite } from "@logistics/api-client";

/** Roles the backend accepts on an invitation. */
export const INVITE_ROLES = ["staff", "warehouse", "finance", "admin", "driver"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export const INVITE_EMAIL_MAX = 200;

export function isInviteRole(role: string): role is InviteRole {
  return (INVITE_ROLES as readonly string[]).includes(role);
}

export interface InviteDraft {
  email: string;
  roles: readonly string[];
}

export interface InviteDraftErrors {
  email: boolean;
  roles: boolean;
}

export function isValidInviteEmail(value: string): boolean {
  const text = value.trim();
  return (
    text.length > 0 &&
    text.length <= INVITE_EMAIL_MAX &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)
  );
}

export function inviteDraftErrors(draft: InviteDraft): InviteDraftErrors {
  return {
    email: !isValidInviteEmail(draft.email),
    roles: draft.roles.filter(isInviteRole).length === 0,
  };
}

export interface InviteInputResult {
  valid: boolean;
  errors: InviteDraftErrors;
  input: { email: string; roles: string[] } | null;
}

/** Builds the create payload: trimmed lowercase email and unique known roles. */
export function buildInviteInput(draft: InviteDraft): InviteInputResult {
  const errors = inviteDraftErrors(draft);
  const roles = [...new Set(draft.roles.filter(isInviteRole))];
  const valid = !errors.email && !errors.roles;
  return {
    valid,
    errors,
    input: valid ? { email: draft.email.trim().toLowerCase(), roles } : null,
  };
}

export function canRevokeInvite(invite: Pick<UserInvite, "status">): boolean {
  return invite.status === "PENDING";
}

export type InviteChipColor = "warning" | "success" | "default";

export function inviteStatusColor(status: UserInvite["status"]): InviteChipColor {
  if (status === "PENDING") return "warning";
  if (status === "ACCEPTED") return "success";
  return "default";
}

/** Turns the relative `inviteUrl` from the API into a shareable absolute link. */
export function resolveInviteUrl(inviteUrl: string, origin = ""): string {
  try {
    return origin ? new URL(inviteUrl, origin).toString() : inviteUrl;
  } catch {
    return inviteUrl;
  }
}

type ClipboardLike = { writeText?: (value: string) => Promise<void> };

/** Copies text with the async clipboard API; false when unavailable or denied. */
export async function copyText(
  text: string,
  clipboard: ClipboardLike | null | undefined =
    typeof navigator === "undefined"
      ? null
      : (navigator as Navigator & { clipboard?: ClipboardLike }).clipboard,
): Promise<boolean> {
  if (!clipboard?.writeText) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export const INVITES_QUERY_KEY = ["platform-invites"] as const;

export interface InvitesCache {
  items: UserInvite[];
}

/**
 * Marks one invitation as revoked without mutating the cached snapshot, so a
 * failed request can roll back by restoring the previous object.
 */
export function markInviteRevoked(
  current: InvitesCache | undefined,
  id: string,
): InvitesCache | undefined {
  if (!current) return current;
  return {
    ...current,
    items: current.items.map((invite): UserInvite =>
      invite.id === id ? { ...invite, status: "REVOKED" } : invite,
    ),
  };
}

/** Cancels in-flight list fetches, snapshots the cache and applies REVOKED. */
export async function beginOptimisticInviteRevoke(
  queryClient: QueryClient,
  id: string,
): Promise<{ previous: InvitesCache | undefined }> {
  await queryClient.cancelQueries({ queryKey: INVITES_QUERY_KEY });
  const previous = queryClient.getQueryData<InvitesCache>(INVITES_QUERY_KEY);
  queryClient.setQueryData<InvitesCache>(INVITES_QUERY_KEY, (current) =>
    markInviteRevoked(current, id),
  );
  return { previous };
}

export function rollbackInviteRevoke(
  queryClient: QueryClient,
  previous: InvitesCache | undefined,
): void {
  if (previous !== undefined) {
    queryClient.setQueryData<InvitesCache>(INVITES_QUERY_KEY, previous);
  }
}

export interface RevokeInviteGuard {
  /** Reserves the mutation slot; false while a revoke is already running. */
  tryStart(id: string): boolean;
  /** Releases the slot for the request that reserved it. */
  finish(id: string): void;
  activeId(): string | null;
}

/** Blocks duplicate clicks on the same row and concurrent revoke requests. */
export function createRevokeInviteGuard(): RevokeInviteGuard {
  let active: string | null = null;
  return {
    tryStart(id) {
      if (active !== null) return false;
      active = id;
      return true;
    },
    finish(id) {
      if (active === id) active = null;
    },
    activeId() {
      return active;
    },
  };
}
