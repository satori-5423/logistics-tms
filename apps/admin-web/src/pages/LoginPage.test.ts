import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import { InternalAccessDeniedError, isPublicAuthPath, shouldRedirectToLogin } from "../auth.tsx";
import {
  acceptInviteErrorMessage,
  loginErrorMessage,
  validateAcceptInviteInput,
} from "./LoginPage.tsx";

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

describe("validateAcceptInviteInput", () => {
  const valid = {
    token: "invite-token",
    username: "new.staff",
    password: "Password#1",
    confirmPassword: "Password#1",
  };

  it("accepts a valid invite form", () => {
    expect(validateAcceptInviteInput(valid, t)).toBeNull();
  });

  it("rejects a missing invite token", () => {
    expect(validateAcceptInviteInput({ ...valid, token: null }, t)).toBe(
      "auth.inviteLinkInvalid",
    );
  });

  it("rejects invalid usernames", () => {
    expect(validateAcceptInviteInput({ ...valid, username: "ab" }, t)).toBe(
      "auth.inviteUsernameInvalid",
    );
    expect(validateAcceptInviteInput({ ...valid, username: "bad name" }, t)).toBe(
      "auth.inviteUsernameInvalid",
    );
  });

  it("requires at least 8 password characters", () => {
    expect(
      validateAcceptInviteInput({ ...valid, password: "short", confirmPassword: "short" }, t),
    ).toBe("auth.passwordTooShort");
  });

  it("requires matching passwords", () => {
    expect(validateAcceptInviteInput({ ...valid, confirmPassword: "Different#1" }, t)).toBe(
      "auth.passwordMismatch",
    );
  });
});

describe("acceptInviteErrorMessage", () => {
  it("maps throttling to the too-many-attempts message", () => {
    expect(acceptInviteErrorMessage(new ApiError(403, null), t)).toBe("auth.tooManyAttempts");
    expect(acceptInviteErrorMessage(new ApiError(429, null), t)).toBe("auth.tooManyAttempts");
  });

  it("maps username/email conflicts", () => {
    const conflict = new ApiError(409, {
      error: { code: "CONFLICT", message: "username or email already exists" },
    });
    expect(acceptInviteErrorMessage(conflict, t)).toBe("auth.inviteConflict");
  });

  it("maps invalid or expired invites", () => {
    const invalid = new ApiError(400, {
      error: { code: "VALIDATION_FAILED", message: "invalid or expired invite" },
    });
    expect(acceptInviteErrorMessage(invalid, t)).toBe("auth.inviteInvalid");
  });

  it("falls back to a generic activation error", () => {
    expect(acceptInviteErrorMessage(new Error("network"), t)).toBe("auth.acceptInviteFailed");
  });
});

describe("accept-invite public route", () => {
  it("does not redirect unauthenticated visitors away from /accept-invite", () => {
    expect(isPublicAuthPath("/accept-invite")).toBe(true);
    expect(shouldRedirectToLogin(true, null, "/accept-invite")).toBe(false);
  });

  it("still redirects protected routes", () => {
    expect(isPublicAuthPath("/orders")).toBe(false);
    expect(shouldRedirectToLogin(true, null, "/orders")).toBe(true);
  });
});
