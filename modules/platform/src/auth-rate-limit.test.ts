import { describe, expect, it } from "vitest";
import { authRateLimitConfigFromEnv } from "./auth-rate-limit.ts";

describe("authRateLimitConfigFromEnv", () => {
  it("returns no overrides when the environment is empty", () => {
    expect(authRateLimitConfigFromEnv({})).toEqual({});
  });

  it("parses positive limits and ignores invalid values", () => {
    const config = authRateLimitConfigFromEnv({
      AUTH_LOGIN_IP_LIMIT: "1000",
      AUTH_LOGIN_ACCOUNT_LIMIT: "0",
      AUTH_REGISTER_LIMIT: "abc",
      AUTH_REFRESH_IP_LIMIT: "200",
      AUTH_LOGOUT_IP_LIMIT: "201",
      AUTH_PASSWORD_RESET_IP_LIMIT: "202",
      AUTH_PASSWORD_RESET_EMAIL_LIMIT: "203",
      AUTH_PASSWORD_RESET_CONFIRM_IP_LIMIT: "204",
    });
    expect(config.loginIp?.limit).toBe(1000);
    expect(config.loginAccount).toBeUndefined();
    expect(config.register).toBeUndefined();
    expect(config.refreshIp?.limit).toBe(200);
    expect(config.logoutIp?.limit).toBe(201);
    expect(config.passwordResetIp?.limit).toBe(202);
    expect(config.passwordResetEmail?.limit).toBe(203);
    expect(config.passwordResetConfirmIp?.limit).toBe(204);
  });
});
