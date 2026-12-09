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
    });
    expect(config.loginIp?.limit).toBe(1000);
    expect(config.loginAccount).toBeUndefined();
    expect(config.register).toBeUndefined();
  });
});
