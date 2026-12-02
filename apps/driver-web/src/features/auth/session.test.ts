import { describe, expect, it } from "vitest";
import { ApiError, type Principal } from "@logistics/api-client";
import {
  isPublicAuthPath,
  shouldClearSessionOnAuthError,
  shouldRedirectToLogin,
} from "./session.ts";

const principal: Principal = {
  userId: "u1",
  tenantId: "t1",
  username: "driver",
  roles: ["driver"],
  permissions: ["driver:read"],
};

describe("shouldClearSessionOnAuthError", () => {
  it("clears only expired or forbidden sessions", () => {
    expect(shouldClearSessionOnAuthError(new ApiError(401, null))).toBe(true);
    expect(shouldClearSessionOnAuthError(new ApiError(403, null))).toBe(true);
  });

  it("keeps the session on network and server failures", () => {
    expect(shouldClearSessionOnAuthError(new ApiError(500, null))).toBe(false);
    expect(shouldClearSessionOnAuthError(new TypeError("network"))).toBe(false);
  });
});

describe("shouldRedirectToLogin", () => {
  it("redirects protected paths after bootstrap when there is no principal", () => {
    expect(shouldRedirectToLogin(true, null, "/tasks")).toBe(true);
    expect(shouldRedirectToLogin(false, null, "/tasks")).toBe(false);
  });

  it("keeps login public and signed-in users in place", () => {
    expect(shouldRedirectToLogin(true, null, "/login")).toBe(false);
    expect(shouldRedirectToLogin(true, principal, "/tasks")).toBe(false);
    expect(isPublicAuthPath("/login")).toBe(true);
  });
});
