import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import { InternalAccessDeniedError } from "../auth.tsx";
import { loginErrorMessage } from "./LoginPage.tsx";

const t = (key: string) => key;

describe("loginErrorMessage", () => {
  it("maps a 403 throttle response to the too-many-attempts message", () => {
    expect(loginErrorMessage(new ApiError(403, null), t)).toBe("auth.tooManyAttempts");
  });

  it("keeps 401 as an invalid-credentials error", () => {
    expect(loginErrorMessage(new ApiError(401, null), t)).toBe("auth.loginFailed");
  });

  it("preserves the internal-access-denied message", () => {
    expect(loginErrorMessage(new InternalAccessDeniedError(), t)).toBe("common.noPermission");
  });

  it("falls back to invalid credentials for unknown failures", () => {
    expect(loginErrorMessage(new Error("network"), t)).toBe("auth.loginFailed");
  });
});
