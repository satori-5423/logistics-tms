import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  buildTotpUri,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from "./totp.ts";

const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("TOTP", () => {
  it("round-trips base32 secrets", () => {
    const raw = Buffer.from("12345678901234567890");
    expect(base32Encode(raw)).toBe(RFC_SECRET);
    expect(base32Decode(RFC_SECRET).toString()).toBe("12345678901234567890");
  });

  it("generates the RFC 6238 SHA1 vector", () => {
    expect(generateTotpCode(RFC_SECRET, 59_000)).toBe("287082");
  });

  it("accepts the current window and one neighbouring step", () => {
    expect(verifyTotpCode(RFC_SECRET, "287082", { timestamp: 59_000 })).toBe(true);
    expect(verifyTotpCode(RFC_SECRET, "287082", { timestamp: 89_000 })).toBe(true);
    expect(verifyTotpCode(RFC_SECRET, "287082", { timestamp: 119_000 })).toBe(false);
  });

  it("rejects malformed codes and secrets", () => {
    expect(verifyTotpCode(RFC_SECRET, "12345", { timestamp: 59_000 })).toBe(false);
    expect(verifyTotpCode(RFC_SECRET, "abcdef", { timestamp: 59_000 })).toBe(false);
    expect(verifyTotpCode("not-base32!", "287082", { timestamp: 59_000 })).toBe(false);
  });

  it("builds a provisioning URI with a stable label", () => {
    const uri = buildTotpUri({ secret: RFC_SECRET, username: "admin" });
    expect(uri).toContain("otpauth://totp/Logistics%20TMS%3Aadmin?");
    expect(uri).toContain(`secret=${RFC_SECRET}`);
    expect(uri).toContain("algorithm=SHA1");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });

  it("generates distinct 20-byte secrets", () => {
    const first = generateTotpSecret();
    const second = generateTotpSecret();
    expect(first).not.toBe(second);
    expect(base32Decode(first)).toHaveLength(20);
  });
});
