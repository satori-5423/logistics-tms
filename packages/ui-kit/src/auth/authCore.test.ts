import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";
import type { Principal } from "@logistics/api-client";
import { createAuthCore } from "./createAuthCore.tsx";
import { isPublicAuthPath, shouldRedirectToLogin } from "./guards.ts";
import {
  resolveBootstrapPrincipal,
  shouldClearSessionOnAuthError,
  shouldRetrySessionBootstrap,
} from "./session.ts";
import type { StorageLike } from "../storage.ts";
import {
  readStoredPrincipal,
  readStoredSession,
  removeStoredSession,
  sessionStorageKeys,
  writeStoredPrincipal,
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

  it("stores the minimal principal under an independent key and removes it with the session", () => {
    const { storage, values } = memoryStorage({ "logistics.language": "zh-CN" });
    const withCustomer: Principal = { ...principal, customerId: "c1" };

    writeStoredSession(
      "logistics.admin",
      { token: "access", refreshToken: "refresh", principal: withCustomer },
      storage,
    );
    expect(JSON.parse(values.get("logistics.admin.principal")!)).toEqual(withCustomer);
    expect(readStoredPrincipal("logistics.admin", storage)).toEqual(withCustomer);
    expect(readStoredPrincipal("logistics.admin", storage, (value) => value.userId === "other")).toBeNull();

    removeStoredSession("logistics.admin", storage);
    expect(values.get("logistics.admin.principal")).toBeUndefined();
    expect(values.get("logistics.language")).toBe("zh-CN");
  });

  it("drops extra fields when writing a cached principal", () => {
    const { storage, values } = memoryStorage();
    const extra = { ...principal, extra: "not persisted" } as Principal;
    writeStoredPrincipal("logistics.admin", extra, storage);
    expect(JSON.parse(values.get("logistics.admin.principal")!)).toEqual(principal);
  });

  it("keeps legacy token-only storage compatible and ignores malformed cached principals", () => {
    const { storage } = memoryStorage({
      "logistics.admin.token": "access",
      "logistics.admin.refreshToken": "refresh",
    });
    expect(readStoredSession("logistics.admin", storage)).toEqual({
      token: "access",
      refreshToken: "refresh",
    });
    expect(readStoredPrincipal("logistics.admin", storage)).toBeNull();

    for (const raw of [
      "{not json",
      JSON.stringify([]),
      JSON.stringify({ userId: "u1" }),
      JSON.stringify({ ...principal, roles: "admin" }),
    ]) {
      const { storage: malformed } = memoryStorage({ "logistics.admin.principal": raw });
      expect(readStoredPrincipal("logistics.admin", malformed)).toBeNull();
    }
  });

  it("returns null when cached principal storage throws", () => {
    const storage: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(readStoredPrincipal("logistics.admin", storage)).toBeNull();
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

describe("resolveBootstrapPrincipal", () => {
  it("keeps the cached principal when /me fails offline", async () => {
    const result = await resolveBootstrapPrincipal({
      cachedPrincipal: principal,
      loadPrincipal: async () => {
        throw new TypeError("offline");
      },
      validatePrincipal: allowAnyPrincipal,
    });
    expect(result).toEqual({ principal, clearSession: false, persistPrincipal: false });
  });

  it("clears the session on 401 and 403", async () => {
    for (const status of [401, 403]) {
      const result = await resolveBootstrapPrincipal({
        cachedPrincipal: principal,
        loadPrincipal: async () => {
          throw new ApiError(status, null);
        },
        validatePrincipal: allowAnyPrincipal,
      });
      expect(result).toEqual({ principal: null, clearSession: true, persistPrincipal: false });
    }
  });

  it("returns a fresh valid principal to persist", async () => {
    const fresh: Principal = { ...principal, username: "fresh" };
    const result = await resolveBootstrapPrincipal({
      cachedPrincipal: null,
      loadPrincipal: async () => fresh,
      validatePrincipal: allowAnyPrincipal,
    });
    expect(result).toEqual({ principal: fresh, clearSession: false, persistPrincipal: true });
  });

  it("clears the session when the loaded principal fails validation", async () => {
    const customerPrincipal: Principal = { ...principal, roles: ["customer"] };
    const result = await resolveBootstrapPrincipal({
      cachedPrincipal: null,
      loadPrincipal: async () => customerPrincipal,
      validatePrincipal: isInternalPrincipal,
    });
    expect(result).toEqual({ principal: null, clearSession: true, persistPrincipal: false });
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

describe("createAuthCore offline reload", () => {
  function renderProbe(
    core: ReturnType<typeof createAuthCore>,
  ): string {
    function Probe() {
      const { principal: current, ready } = core.useAuth();
      return createElement("span", null, `${current?.username ?? "anonymous"}:${ready}`);
    }
    return renderToStaticMarkup(createElement(core.AuthProvider, { children: createElement(Probe) }));
  }

  it("restores a validated cached principal before /me completes", () => {
    const { storage } = memoryStorage({
      "logistics.admin.token": "access",
      "logistics.admin.refreshToken": "refresh",
      "logistics.admin.principal": JSON.stringify(principal),
    });
    const core = createAuthCore({
      storagePrefix: "logistics.admin",
      apiBaseUrl: "http://127.0.0.1:18082",
      validatePrincipal: isInternalPrincipal,
      storage,
    });
    expect(renderProbe(core)).toContain("admin:false");
  });

  it("ignores cached principals rejected by the app validator", () => {
    const customerPrincipal: Principal = { ...principal, roles: ["customer"] };
    const { storage } = memoryStorage({
      "logistics.admin.token": "access",
      "logistics.admin.refreshToken": "refresh",
      "logistics.admin.principal": JSON.stringify(customerPrincipal),
    });
    const core = createAuthCore({
      storagePrefix: "logistics.admin",
      apiBaseUrl: "http://127.0.0.1:18082",
      validatePrincipal: isInternalPrincipal,
      storage,
    });
    expect(renderProbe(core)).toContain("anonymous:false");
  });

  it("keeps legacy token-only sessions compatible", () => {
    const { storage } = memoryStorage({
      "logistics.admin.token": "access",
      "logistics.admin.refreshToken": "refresh",
    });
    const core = createAuthCore({
      storagePrefix: "logistics.admin",
      apiBaseUrl: "http://127.0.0.1:18082",
      validatePrincipal: isInternalPrincipal,
      storage,
    });
    expect(renderProbe(core)).toContain("anonymous:false");
  });
});
