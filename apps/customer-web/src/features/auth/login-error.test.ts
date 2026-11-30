import { describe, expect, it } from "vitest";
import { ApiError, type ApiErrorBody } from "@logistics/api-client";
import { loginErrorKey } from "./login-error.ts";

function apiError(status: number, code: string): ApiError {
  const body: ApiErrorBody = { error: { code, message: "server message" } };
  return new ApiError(status, body);
}

describe("loginErrorKey", () => {
  it("maps throttled sign-in attempts to the shared message", () => {
    expect(loginErrorKey(apiError(403, "FORBIDDEN"))).toBe("auth.tooManyAttempts");
  });

  it("keeps other API failures on the credential error", () => {
    expect(loginErrorKey(apiError(401, "UNAUTHORIZED"))).toBe("auth.loginFailed");
    expect(loginErrorKey(apiError(500, "INTERNAL"))).toBe("auth.loginFailed");
  });

  it("keeps non-API errors on the credential error", () => {
    expect(loginErrorKey(new Error("network down"))).toBe("auth.loginFailed");
    expect(loginErrorKey(undefined)).toBe("auth.loginFailed");
  });
});
