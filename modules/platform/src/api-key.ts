import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export interface GeneratedApiKey {
  token: string;
  prefix: string;
  secretHash: string;
}

const API_KEY_TOKEN = /^ltms_([A-Za-z0-9]+)_(.+)$/;

export function hashApiKeySecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function generateApiKey(): GeneratedApiKey {
  const prefix = randomBytes(8).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  return {
    token: `ltms_${prefix}_${secret}`,
    prefix,
    secretHash: hashApiKeySecret(secret),
  };
}

export function parseApiKeyToken(token: string): { prefix: string; secret: string } | null {
  const match = API_KEY_TOKEN.exec(token);
  if (!match) return null;
  return { prefix: match[1]!, secret: match[2]! };
}

export function matchesApiKeySecret(secret: string, expectedHash: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(expectedHash)) return false;
  const actual = Buffer.from(hashApiKeySecret(secret), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
