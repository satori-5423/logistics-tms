import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";
import type { Principal } from "@logistics/api-client";
import { createAuthCore } from "./createAuthCore.tsx";
import { isPublicAuthPath, shouldRedirectToLogin } from "./guards.ts";
import { shouldClearSessionOnAuthError, shouldRetrySessionBootstrap } from "./session.ts";
import type { StorageLike } from "../storage.ts";
import {
  readStoredSession,
  removeStoredSession,
  sessionStorageKeys,
  writeStoredSession,
} from "./storage.ts";
import { allowAnyPrincipal, isDriverPrincipal, isInternalPrincipal } from "./validators.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const storage: StorageLike = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
    removeItem: vi.fn((key: string) => void values.delete(key)),
  };
  return { storage, values };
}

const principal: Principal = {
  userId: "u1",
  tenantId: "t1",
  username: "admin",
  roles: ["admin"],
  permissions: ["platform:admin"],
};

describe("session storage", () => {
  it("keeps the admin token keys and does not touch language", () => {
    expect(sessionStorageKeys("logistics.admin")).toEqual({
      token: "logistics.admin.token",
      refreshToken: "logistics.admin.refreshToken",
    });
  });

  it("writes, reads and removes only the prefixed token keys", () => {
    const { storage, values } = memoryStorage({ "logistics.language": "zh-CN" });
    writeStoredSession(
      "logistics.admin",
      { token: "access", refreshToken: "refresh" },
      storage,
    );
    expect(readStoredSession("logistics.admin", storage)).toEqual({
      token: "access",
      refreshToken: "refresh",
    });
    expect(values.get("logistics.language")).toBe("zh-CN");

    removeStoredSession("logistics.admin", storage);
    expect(readStoredSession("logistics.admin", storage)).toEqual({
      token: null,
      refreshToken: null,
    });
    expect(values.get("logistics.language")).toBe("zh-CN");
  });

  it("isolates apps by prefix", () => {
    const { storage } = memoryStorage({ "logistics.admin.token": "admin-token" });
    expect(readStoredSession("logistics.customer", storage)).toEqual({
      token: null,
      refreshToken: null,
    });
    expect(readStoredSession("logistics.admin", storage).token).toBe("admin-token");
  });

  it("returns an empty session when storage throws", () => {
    const storage: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(readStoredSession("logistics.admin", storage)).toEqual({
      token: null,
      refreshToken: null,
    });
  });
});

describe("session bootstrap", () => {
  it("clears only 401/403 and keeps transient failures", () => {
    expect(shouldClearSessionOnAuthError(new ApiError(401, null))).toBe(true);
    expect(shouldClearSessionOnAuthError(new ApiError(403, null))).toBe(true);
    expect(shouldClearSessionOnAuthError(new ApiError(500, null))).toBe(false);
    expect(shouldClearSessionOnAuthError(new TypeError("network failed"))).toBe(false);
  });

  it("does not retry session bootstrap endpoints", () => {
    expect(shouldRetrySessionBootstrap(["auth", "login"])).toBe(false);
    expect(shouldRetrySessionBootstrap(["auth", "refresh"])).toBe(false);
    expect(shouldRetrySessionBootstrap(["auth", "logout"])).toBe(false);
    expect(shouldRetrySessionBootstrap(["auth", "me"])).toBe(true);
    expect(shouldRetrySessionBootstrap(["orders", "list"])).toBe(true);
  });
});

describe("auth guards", () => {
  it("uses the default public auth paths", () => {
    expect(isPublicAuthPath("/login")).toBe(true);
    expect(isPublicAuthPath("/forgot-password")).toBe(true);
    expect(isPublicAuthPath("/reset-password")).toBe(true);
    expect(isPublicAuthPath("/orders")).toBe(false);
  });

  it("accepts custom public paths", () => {
    expect(isPublicAuthPath("/register", ["/login", "/register"])).toBe(true);
    expect(isPublicAuthPath("/forgot-password", ["/login", "/register"])).toBe(false);
  });

  it("redirects protected paths only after bootstrap without a principal", () => {
    expect(shouldRedirectToLogin(true, null, "/orders")).toBe(true);
    expect(shouldRedirectToLogin(true, null, "/login")).toBe(false);
    expect(shouldRedirectToLogin(false, null, "/orders")).toBe(false);
    expect(shouldRedirectToLogin(true, principal, "/orders")).toBe(false);
  });
});

describe("principal validators", () => {
  it("rejects customer-only accounts from the internal console", () => {
    expect(isInternalPrincipal(principal)).toBe(true);
    expect(isInternalPrincipal({ ...principal, roles: ["staff"] })).toBe(true);
    expect(isInternalPrincipal({ ...principal, roles: ["customer"] })).toBe(false);
    expect(isInternalPrincipal({ ...principal, roles: ["customer", "staff"] })).toBe(true);
  });

  it("requires the driver role for the driver portal", () => {
    expect(isDriverPrincipal({ ...principal, roles: ["driver"] })).toBe(true);
    expect(isDriverPrincipal(principal)).toBe(false);
  });

  it("allows any principal for the customer portal", () => {
    expect(allowAnyPrincipal({ ...principal, roles: ["customer"] })).toBe(true);
  });
});

describe("createAuthCore", () => {
  it("scopes storage and guard helpers through its options", () => {
    const { storage } = memoryStorage({
      "logistics.admin.token": "access",
      "logistics.admin.refreshToken": "refresh",
    });
    const core = createAuthCore({
      storagePrefix: "logistics.admin",
      apiBaseUrl: "http://127.0.0.1:18082",
      publicAuthPaths: ["/login", "/register"],
      storage,
    });

    expect(core.readStoredSession()).toEqual({
      token: "access",
      refreshToken: "refresh",
    });
    expect(core.isPublicAuthPath("/register")).toBe(true);
    expect(core.isPublicAuthPath("/forgot-password")).toBe(false);
    expect(core.shouldRedirectToLogin(true, null, "/orders")).toBe(true);
  });
});
