import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";
import type { Principal } from "@logistics/api-client";
import {
  isInternalPrincipal,
  isPublicAuthPath,
  readStoredSession,
  shouldClearSessionOnAuthError,
  shouldRedirectToLogin,
} from "./auth.tsx";

const admin: Principal = {
  userId: "u1",
  tenantId: "t1",
  username: "admin",
  roles: ["admin"],
  permissions: ["platform:admin"],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readStoredSession", () => {
  it("restores both tokens on startup without touching the language key", () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        ({
          "logistics.admin.token": "access-token",
          "logistics.admin.refreshToken": "refresh-token",
          "logistics.language": "zh-CN",
        })[key] ?? null,
      setItem,
    });

    expect(readStoredSession()).toEqual({
      token: "access-token",
      refreshToken: "refresh-token",
    });
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe("shouldClearSessionOnAuthError", () => {
  it("clears only expired or forbidden sessions", () => {
    expect(shouldClearSessionOnAuthError(new ApiError(401, null))).toBe(true);
    expect(shouldClearSessionOnAuthError(new ApiError(403, null))).toBe(true);
  });

  it("keeps the session on network and server failures", () => {
    expect(shouldClearSessionOnAuthError(new ApiError(500, null))).toBe(false);
    expect(shouldClearSessionOnAuthError(new TypeError("network failed"))).toBe(false);
  });
});

describe("shouldRedirectToLogin", () => {
  it("redirects protected paths without a principal after bootstrap", () => {
    expect(shouldRedirectToLogin(true, null, "/orders")).toBe(true);
  });

  it("keeps login and password reset paths public", () => {
    expect(isPublicAuthPath("/login")).toBe(true);
    expect(isPublicAuthPath("/forgot-password")).toBe(true);
    expect(isPublicAuthPath("/reset-password")).toBe(true);
    expect(shouldRedirectToLogin(true, null, "/login")).toBe(false);
  });

  it("does not redirect while loading or when signed in", () => {
    expect(shouldRedirectToLogin(false, null, "/orders")).toBe(false);
    expect(shouldRedirectToLogin(true, admin, "/orders")).toBe(false);
  });
});

describe("isInternalPrincipal", () => {
  it("keeps customer-only accounts out of the internal console", () => {
    expect(isInternalPrincipal(admin)).toBe(true);
    expect(isInternalPrincipal({ ...admin, roles: ["staff"] })).toBe(true);
    expect(isInternalPrincipal({ ...admin, roles: ["customer"] })).toBe(false);
  });
});
