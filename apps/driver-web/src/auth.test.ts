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
  driverAuthOptions,
  isPublicAuthPath,
  shouldRedirectToLogin,
} from "./auth.tsx";
import { DriverRoleError } from "./features/auth/driver.ts";

const driver: Principal = {
  userId: "u1",
  tenantId: "t1",
  username: "driver1",
  roles: ["driver"],
  permissions: ["driver:read", "driver:write"],
};

const customer: Principal = {
  userId: "u2",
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

describe("driver auth configuration", () => {
  it("keeps the driver token keys", () => {
    expect(driverAuthOptions.storagePrefix).toBe("logistics.driver");
    expect(sessionStorageKeys(driverAuthOptions.storagePrefix!)).toEqual({
      token: "logistics.driver.token",
      refreshToken: "logistics.driver.refreshToken",
    });
  });

  it("accepts only driver principals and rejects others with DriverRoleError", () => {
    expect(driverAuthOptions.validatePrincipal?.(driver)).toBe(true);
    expect(driverAuthOptions.validatePrincipal?.(customer)).toBe(false);
    expect(driverAuthOptions.createInvalidPrincipalError?.()).toBeInstanceOf(DriverRoleError);
  });

  it("treats only /login as public and redirects protected paths", () => {
    expect(isPublicAuthPath("/login")).toBe(true);
    expect(isPublicAuthPath("/tasks")).toBe(false);
    expect(shouldRedirectToLogin(true, null, "/tasks")).toBe(true);
    expect(shouldRedirectToLogin(true, null, "/login")).toBe(false);
    expect(shouldRedirectToLogin(true, driver, "/tasks")).toBe(false);
  });
});

describe("driver session bootstrap errors", () => {
  it("keeps stored tokens on a 500 response", () => {
    const { storage, values } = memoryStorage({
      "logistics.driver.token": "access",
      "logistics.driver.refreshToken": "refresh",
    });
    const core = createAuthCore({ ...driverAuthOptions, storage });
    expect(core.readStoredSession()).toEqual({ token: "access", refreshToken: "refresh" });

    const error = new ApiError(500, null);
    if (shouldClearSessionOnAuthError(error)) {
      removeStoredSession("logistics.driver", storage);
    }
    expect(values.get("logistics.driver.token")).toBe("access");
    expect(values.get("logistics.driver.refreshToken")).toBe("refresh");
  });

  it("clears stored tokens on a 401 response", () => {
    const { storage, values } = memoryStorage({
      "logistics.driver.token": "access",
      "logistics.driver.refreshToken": "refresh",
    });
    const error = new ApiError(401, null);
    if (shouldClearSessionOnAuthError(error)) {
      removeStoredSession("logistics.driver", storage);
    }
    expect(values.get("logistics.driver.token")).toBeUndefined();
    expect(values.get("logistics.driver.refreshToken")).toBeUndefined();
  });
});
