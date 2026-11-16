import { createHmac, timingSafeEqual } from "node:crypto";

export const DEFAULT_SIGNED_URL_TTL_SECONDS = 5 * 60;

export interface SignedFilePayload {
  tenantId: string;
  fileId: string;
  expiresAt: Date;
}

export type FileTokenResult =
  | { ok: true; tenantId: string; fileId: string; expiresAt: Date }
  | { ok: false; reason: "invalid" | "expired" };

const PAYLOAD_BYTES = 36;
const SIGNATURE_BYTES = 32;

function signature(secret: string, payload: Buffer): Buffer {
  return createHmac("sha256", secret).update(payload).digest();
}

function uuidToBytes(value: string): Buffer {
  const hex = value.replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error("invalid uuid in signed file token");
  return Buffer.from(hex, "hex");
}

function bytesToUuid(value: Buffer): string {
  const hex = value.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function signFileToken(
  secret: string,
  input: { tenantId: string; fileId: string; expiresAt: Date },
): string {
  const payload = Buffer.alloc(PAYLOAD_BYTES);
  uuidToBytes(input.tenantId).copy(payload, 0);
  uuidToBytes(input.fileId).copy(payload, 16);
  payload.writeUInt32BE(Math.floor(input.expiresAt.getTime() / 1000) >>> 0, 32);
  return `${payload.toString("base64url")}.${signature(secret, payload).toString("base64url")}`;
}

export function verifyFileToken(
  secret: string,
  token: string,
  now = Date.now(),
): FileTokenResult {
  const [encodedPayload, encodedSignature, ...extra] = token.split(".");
  if (!encodedPayload || !encodedSignature || extra.length > 0) {
    return { ok: false, reason: "invalid" };
  }

  const payload = Buffer.from(encodedPayload, "base64url");
  const provided = Buffer.from(encodedSignature, "base64url");
  if (payload.length !== PAYLOAD_BYTES || provided.length !== SIGNATURE_BYTES) {
    return { ok: false, reason: "invalid" };
  }
  const expected = signature(secret, payload);
  if (!timingSafeEqual(provided, expected)) {
    return { ok: false, reason: "invalid" };
  }

  const expiresAt = new Date(payload.readUInt32BE(32) * 1000);
  if (expiresAt.getTime() <= now) {
    return { ok: false, reason: "expired" };
  }
  return {
    ok: true,
    tenantId: bytesToUuid(payload.subarray(0, 16)),
    fileId: bytesToUuid(payload.subarray(16, 32)),
    expiresAt,
  };
}
