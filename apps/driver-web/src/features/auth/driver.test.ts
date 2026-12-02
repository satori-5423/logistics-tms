import { describe, expect, it } from "vitest";
import { ApiError, type ApiErrorBody } from "@logistics/api-client";
import { DriverRoleError, hasDriverRole, loginErrorKey } from "./driver.ts";

function apiError(status: number, code: string): ApiError {
  const body: ApiErrorBody = { error: { code, message: "server message" } };
  return new ApiError(status, body);
}

describe("hasDriverRole", () => {
  it("accepts driver principals and rejects others", () => {
    expect(hasDriverRole({ roles: ["driver"] })).toBe(true);
    expect(hasDriverRole({ roles: ["customer"] })).toBe(false);
  });
});

describe("loginErrorKey", () => {
  it("maps the driver role rejection", () => {
    expect(loginErrorKey(new DriverRoleError())).toBe("auth.driverRoleRequired");
  });

  it("maps throttled attempts and keeps other failures generic", () => {
    expect(loginErrorKey(apiError(403, "FORBIDDEN"))).toBe("auth.tooManyAttempts");
    expect(loginErrorKey(apiError(401, "UNAUTHORIZED"))).toBe("auth.loginFailed");
    expect(loginErrorKey(new Error("network"))).toBe("auth.loginFailed");
  });
});
