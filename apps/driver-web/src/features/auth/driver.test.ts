import { describe, expect, it } from "vitest";
import { ApiError, type ApiErrorBody } from "@logistics/api-client";
import { DriverRoleError, loginErrorKey } from "./driver.ts";

function apiError(status: number, code: string): ApiError {
  const body: ApiErrorBody = { error: { code, message: "server message" } };
  return new ApiError(status, body);
}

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
