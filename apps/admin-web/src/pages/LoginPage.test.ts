import { describe, expect, it } from "vitest";
import { ApiError } from "@logistics/api-client";
import { commonResources } from "@logistics/i18n";
import { uiKitResources } from "@logistics/ui-kit";
import { InternalAccessDeniedError, isPublicAuthPath, shouldRedirectToLogin } from "../auth.tsx";
import {
  acceptInviteErrorMessage,
  acceptInviteView,
  checkInviteToken,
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

describe("checkInviteToken", () => {
  it("accepts a token the API reports as valid", async () => {
    await expect(checkInviteToken(async () => ({ valid: true }), t)).resolves.toEqual({
      status: "valid",
      warning: null,
    });
  });

  it("reports an invalid or expired invite immediately", async () => {
    await expect(checkInviteToken(async () => ({ valid: false }), t)).resolves.toEqual({
      status: "invalid",
      warning: null,
    });
  });

  it("falls back to an unverified warning when validation cannot complete", async () => {
    await expect(
      checkInviteToken(async () => {
        throw new ApiError(429, null);
      }, t),
    ).resolves.toEqual({ status: "unverified", warning: "auth.tooManyAttempts" });
    await expect(
      checkInviteToken(async () => {
        throw new TypeError("offline");
      }, t),
    ).resolves.toEqual({ status: "unverified", warning: "auth.acceptInviteFailed" });
  });
});

describe("acceptInviteView", () => {
  it("shows a loading state while checking the token", () => {
    expect(acceptInviteView("checking", t)).toEqual({
      loading: true,
      showForm: false,
      canSubmit: false,
      error: null,
    });
  });

  it("shows the invalid link error without a form for missing or invalid tokens", () => {
    for (const status of ["missing", "invalid"] as const) {
      expect(acceptInviteView(status, t)).toEqual({
        loading: false,
        showForm: false,
        canSubmit: false,
        error: "auth.inviteLinkInvalid",
      });
    }
  });

  it("keeps the form submittable for valid and unverified tokens", () => {
    for (const status of ["valid", "unverified"] as const) {
      expect(acceptInviteView(status, t)).toEqual({
        loading: false,
        showForm: true,
        canSubmit: true,
        error: null,
      });
    }
  });
});

describe("accept invite locale keys", () => {
  const keys = [
    "auth.acceptInviteTitle",
    "auth.acceptInviteHint",
    "auth.acceptInviteSubmit",
    "auth.acceptInviteSuccess",
    "auth.inviteLinkInvalid",
    "auth.inviteInvalid",
    "auth.inviteConflict",
    "auth.inviteUsernameInvalid",
    "auth.acceptInviteFailed",
    "auth.tooManyAttempts",
    "auth.backToLogin",
  ];

  function resolve(bundle: Record<string, unknown>, key: string): unknown {
    return key.split(".").reduce<unknown>((current, part) => {
      if (current && typeof current === "object" && part in current) {
        return (current as Record<string, unknown>)[part];
      }
      return undefined;
    }, bundle);
  }

  it("defines accept-invite copy in all three locales", () => {
    for (const [locale, kit] of Object.entries(uiKitResources)) {
      const common = commonResources[locale] ?? {};
      const bundle = {
        ...common,
        ...kit,
        auth: {
          ...((common.auth as Record<string, unknown> | undefined) ?? {}),
          ...((kit.auth as Record<string, unknown> | undefined) ?? {}),
        },
      };
      for (const key of keys) {
        const value = resolve(bundle, key);
        expect(value, `${locale}:${key}`).toBeTypeOf("string");
        expect(value, `${locale}:${key}`).not.toBe("");
        expect(value, `${locale}:${key}`).not.toBe(key);
      }
    }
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
