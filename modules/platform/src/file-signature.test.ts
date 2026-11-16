import { describe, expect, it } from "vitest";
import { signFileToken, verifyFileToken } from "./file-signature.ts";

const SECRET = "test-secret-0123456789abcdef";
const TENANT_A = "00000000-0000-4000-8000-000000000001";
const TENANT_B = "00000000-0000-4000-8000-000000000002";
const FILE_A = "00000000-0000-4000-8000-000000000003";

describe("signed file tokens", () => {
  it("signs and verifies tenant and file bindings", () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const token = signFileToken(SECRET, { tenantId: TENANT_A, fileId: FILE_A, expiresAt });
    expect(verifyFileToken(SECRET, token)).toMatchObject({
      ok: true,
      tenantId: TENANT_A,
      fileId: FILE_A,
    });
  });

  it("rejects expired tokens", () => {
    const token = signFileToken(SECRET, {
      tenantId: TENANT_A,
      fileId: FILE_A,
      expiresAt: new Date(Date.now() - 1_000),
    });
    expect(verifyFileToken(SECRET, token)).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects tampered payloads and signatures", () => {
    const token = signFileToken(SECRET, {
      tenantId: TENANT_A,
      fileId: FILE_A,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const [payload, signature] = token.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({ tid: TENANT_B, fid: FILE_A, exp: 9999999999 }),
    ).toString("base64url");
    expect(verifyFileToken(SECRET, `${forgedPayload}.${signature}`)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifyFileToken(SECRET, `${payload}.${signature}x`)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifyFileToken(SECRET, "not-a-token")).toEqual({ ok: false, reason: "invalid" });
    expect(verifyFileToken("other-secret", token)).toEqual({ ok: false, reason: "invalid" });
  });
});
