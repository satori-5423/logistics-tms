import type { Principal } from "@logistics/api-client";
import { defaultStorage, type StorageLike } from "../storage.ts";

export interface StoredSession {
  token: string | null;
  refreshToken: string | null;
}

export interface Session {
  token: string;
  refreshToken: string;
  principal: Principal;
}

interface SessionStorageKeys {
  token: string;
  refreshToken: string;
}

/** Prefixes keep each app's session isolated while sharing the same storage layout. */
export function sessionStorageKeys(prefix: string): SessionStorageKeys {
  return {
    token: `${prefix}.token`,
    refreshToken: `${prefix}.refreshToken`,
  };
}

function principalStorageKey(prefix: string): string {
  return `${prefix}.principal`;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  return storage === undefined ? defaultStorage() : storage;
}

export function readStoredSession(
  prefix: string,
  storage?: StorageLike | null,
): StoredSession {
  const store = resolveStorage(storage);
  if (!store) return { token: null, refreshToken: null };
  const keys = sessionStorageKeys(prefix);
  try {
    return {
      token: store.getItem(keys.token),
      refreshToken: store.getItem(keys.refreshToken),
    };
  } catch {
    return { token: null, refreshToken: null };
  }
}

export function writeStoredSession(
  prefix: string,
  session: Pick<Session, "token" | "refreshToken"> & { principal?: Principal },
  storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  const keys = sessionStorageKeys(prefix);
  try {
    store.setItem(keys.token, session.token);
    store.setItem(keys.refreshToken, session.refreshToken);
    if (session.principal) writeStoredPrincipal(prefix, session.principal, store);
  } catch {
    // Storage can be unavailable in private browsing; the in-memory session still works.
  }
}

export function removeStoredSession(prefix: string, storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  const keys = sessionStorageKeys(prefix);
  try {
    store.removeItem(keys.token);
    store.removeItem(keys.refreshToken);
    store.removeItem(principalStorageKey(prefix));
  } catch {
    // Ignore storage failures while signing out.
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseStoredPrincipal(raw: string): Principal | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    const { userId, tenantId, username, roles, permissions, customerId } = record;
    if (
      typeof userId !== "string" ||
      typeof tenantId !== "string" ||
      typeof username !== "string" ||
      !isStringArray(roles) ||
      !isStringArray(permissions) ||
      (customerId !== undefined && typeof customerId !== "string")
    ) {
      return null;
    }
    const principal: Principal = {
      userId,
      tenantId,
      username,
      roles: roles as Principal["roles"],
      permissions: permissions as Principal["permissions"],
    };
    if (typeof customerId === "string") principal.customerId = customerId;
    return principal;
  } catch {
    return null;
  }
}

/** Reads the minimal cached principal used to render offline reloads without /me. */
export function readStoredPrincipal(
  prefix: string,
  storage?: StorageLike | null,
  validatePrincipal?: (principal: Principal) => boolean,
): Principal | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(principalStorageKey(prefix));
    if (!raw) return null;
    const principal = parseStoredPrincipal(raw);
    if (!principal) return null;
    if (validatePrincipal && !validatePrincipal(principal)) return null;
    return principal;
  } catch {
    return null;
  }
}

/** Persists only the fields the shell needs so cached principals stay minimal. */
export function writeStoredPrincipal(
  prefix: string,
  principal: Principal,
  storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const minimal: Principal = {
      userId: principal.userId,
      tenantId: principal.tenantId,
      username: principal.username,
      roles: [...principal.roles],
      permissions: [...principal.permissions],
    };
    if (principal.customerId !== undefined) minimal.customerId = principal.customerId;
    store.setItem(principalStorageKey(prefix), JSON.stringify(minimal));
  } catch {
    // Storage can be unavailable in private browsing; the in-memory principal still works.
  }
}
