import { describe, expect, it } from "vitest";
import {
  generateApiKey,
  hashApiKeySecret,
  matchesApiKeySecret,
  parseApiKeyToken,
} from "./api-key.ts";

describe("API keys", () => {
  it("generates a prefixed token and only stores a hash", () => {
    const generated = generateApiKey();
    expect(generated.token).toMatch(/^ltms_[0-9a-f]{16}_[A-Za-z0-9_-]+$/);
    expect(generated.token).toContain(generated.prefix);
    expect(generated.secretHash).toBe(hashApiKeySecret(parseApiKeyToken(generated.token)!.secret));
  });

  it("parses the prefix and secret", () => {
    const generated = generateApiKey();
    expect(parseApiKeyToken(generated.token)).toMatchObject({ prefix: generated.prefix });
    expect(parseApiKeyToken("not-a-token")).toBeNull();
  });

  it("compares the stored secret in constant time", () => {
    const generated = generateApiKey();
    const secret = parseApiKeyToken(generated.token)!.secret;
    expect(matchesApiKeySecret(secret, generated.secretHash)).toBe(true);
    expect(matchesApiKeySecret(`${secret}x`, generated.secretHash)).toBe(false);
    expect(matchesApiKeySecret(secret, "short")).toBe(false);
  });
});
