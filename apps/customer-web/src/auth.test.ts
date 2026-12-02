import { describe, expect, it, vi } from "vitest";
import { ApiError, type Principal } from "@logistics/api-client";
import {
  createAuthCore,
  removeStoredSession,
  sessionStorageKeys,
  shouldClearSessionOnAuthError,
  type StorageLike,
} from "@logistics/ui-kit";
import {
  customerAuthOptions,
  isPublicAuthPath,
  shouldRedirectToLogin,
} from "./auth.tsx";

const customer: Principal = {
  userId: "u1",
  tenantId: "t1",
  username: "customer1",
  roles: ["customer"],
  permissions: [],
  customerId: "c1",
};

const principal: Principal = {
  userId: "u1",
  tenantId: "t1",
  username: "customer1",
  roles: ["customer"],
  permissions: [],
  customerId: "c1",
};

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const storage: StorageLike = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
    removeItem: vi.fn((key: string) => void values.delete(key)),
  };
  return { storage, values };
}

describe("customer auth configuration", () => {
  it("keeps the customer token keys", () => {
    expect(customerAuthOptions.storagePrefix).toBe("logistics.customer");
    expect(sessionStorageKeys(customerAuthOptions.storagePrefix!)).toEqual({
      token: "logistics.customer.token",
      refreshToken: "logistics.customer.refreshToken",
    });
  });

  it("allows customer accounts and treats all auth pages as public", () => {
    expect(customerAuthOptions.validatePrincipal?.(customer)).toBe(true);
    expect(isPublicAuthPath("/login")).toBe(true);
    expect(isPublicAuthPath("/register")).toBe(true);
    expect(isPublicAuthPath("/forgot-password")).toBe(true);
    expect(isPublicAuthPath("/reset-password")).toBe(true);
    expect(isPublicAuthPath("/orders")).toBe(false);
    expect(shouldRedirectToLogin(true, null, "/orders")).toBe(true);
    expect(shouldRedirectToLogin(true, principal, "/orders")).toBe(false);
  });
});

describe("customer session bootstrap errors", () => {
  it("keeps stored tokens on a 500 response", () => {
    const { storage, values } = memoryStorage({
      "logistics.customer.token": "access",
      "logistics.customer.refreshToken": "refresh",
    });
    const core = createAuthCore({ ...customerAuthOptions, storage });
    expect(core.readStoredSession()).toEqual({ token: "access", refreshToken: "refresh" });

    const error = new ApiError(500, null);
    if (shouldClearSessionOnAuthError(error)) {
      removeStoredSession("logistics.customer", storage);
    }
    expect(values.get("logistics.customer.token")).toBe("access");
    expect(values.get("logistics.customer.refreshToken")).toBe("refresh");
  });

  it("clears stored tokens on a 401 response", () => {
    const { storage, values } = memoryStorage({
      "logistics.customer.token": "access",
      "logistics.customer.refreshToken": "refresh",
    });
    const error = new ApiError(401, null);
    if (shouldClearSessionOnAuthError(error)) {
      removeStoredSession("logistics.customer", storage);
    }
    expect(values.get("logistics.customer.token")).toBeUndefined();
    expect(values.get("logistics.customer.refreshToken")).toBeUndefined();
  });
});
