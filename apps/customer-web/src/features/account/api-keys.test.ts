import { describe, expect, it } from "vitest";
import { apiKeyProblem, isApiKeyActive, type CustomerApiKey } from "./api-keys.ts";

const key: CustomerApiKey = {
  id: "11111111-2222-3333-4444-555555555555",
  name: "Reporting job",
  prefix: "lgt_abc123",
  roles: ["customer"],
  createdAt: "2026-12-11T00:00:00.000Z",
  lastUsedAt: null,
  revokedAt: null,
};

describe("apiKeyProblem", () => {
  it("requires a non-empty name", () => {
    expect(apiKeyProblem("")).toBe("required");
    expect(apiKeyProblem("   ")).toBe("required");
  });

  it("rejects names longer than 100 characters", () => {
    expect(apiKeyProblem("a".repeat(101))).toBe("tooLong");
    expect(apiKeyProblem("a".repeat(100))).toBeNull();
    expect(apiKeyProblem("Reporting job")).toBeNull();
  });
});

describe("isApiKeyActive", () => {
  it("treats only keys without a revocation timestamp as active", () => {
    expect(isApiKeyActive(key)).toBe(true);
    expect(isApiKeyActive({ ...key, revokedAt: "2026-12-11T01:00:00.000Z" })).toBe(false);
  });
});
