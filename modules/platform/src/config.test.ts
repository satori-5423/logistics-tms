import { describe, expect, it } from "vitest";
import { loadConfigFromEnv } from "./config.ts";

const DEV_SECRET = "dev-only-change-me-0123456789abcdef0123456789abcdef";

describe("config JWT secret", () => {
  it("keeps the development default outside production", () => {
    expect(loadConfigFromEnv({ NODE_ENV: "development" }).jwtSecret).toBe(DEV_SECRET);
    expect(loadConfigFromEnv({ NODE_ENV: "test" }).jwtSecret).toBe(DEV_SECRET);
  });

  it("requires an explicit non-default secret in production", () => {
    expect(() => loadConfigFromEnv({ NODE_ENV: "production" })).toThrow(/JWT_SECRET/);
    expect(() =>
      loadConfigFromEnv({ NODE_ENV: "production", JWT_SECRET: DEV_SECRET }),
    ).toThrow(/JWT_SECRET/);
    expect(() =>
      loadConfigFromEnv({ NODE_ENV: "production", JWT_SECRET: "short-secret" }),
    ).toThrow(/JWT_SECRET/);
    expect(() =>
      loadConfigFromEnv({ NODE_ENV: "production", JWT_SECRET: "x".repeat(31) }),
    ).toThrow(/JWT_SECRET/);
  });

  it("accepts a non-default secret of at least 32 characters", () => {
    const secret = "x".repeat(32);
    const config = loadConfigFromEnv({ NODE_ENV: "production", JWT_SECRET: secret });
    expect(config.jwtSecret).toBe(secret);
    expect(config.nodeEnv).toBe("production");
  });
});
