import type { Principal } from "@logistics/api-client";

export interface StoredSession {
  token: string | null;
  refreshToken: string | null;
}

export interface Session {
  token: string;
  refreshToken: string;
  principal: Principal;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface SessionStorageKeys {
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

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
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
  session: Pick<Session, "token" | "refreshToken">,
  storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  const keys = sessionStorageKeys(prefix);
  try {
    store.setItem(keys.token, session.token);
    store.setItem(keys.refreshToken, session.refreshToken);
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
  } catch {
    // Ignore storage failures while signing out.
  }
}
