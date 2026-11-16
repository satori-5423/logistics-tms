import { createHmac } from "node:crypto";

export const WEBHOOK_SIGNATURE_HEADER = "x-webhook-signature";
export const WEBHOOK_EVENT_HEADER = "x-webhook-event";
export const WEBHOOK_TIMEOUT_MS = 5_000;
export const WEBHOOK_MAX_ATTEMPTS = 8;
export const WEBHOOK_BATCH_SIZE = 20;
export const WEBHOOK_BACKFILL_LIMIT = 100;
const WEBHOOK_MAX_BACKOFF_SECONDS = 3_600;

/** HMAC-SHA256 over the exact request body, prefixed with `sha256=`. */
export function webhookSignature(secret: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

/**
 * Exponential backoff after a failed attempt: one minute after the first
 * failure, doubling each time and capped at one hour.
 */
export function webhookBackoffSeconds(attempts: number): number {
  if (attempts < 1) return 60;
  return Math.min(WEBHOOK_MAX_BACKOFF_SECONDS, 60 * 2 ** (attempts - 1));
}

/**
 * Normalises an absolute http(s) URL without embedded credentials. Returns
 * null for anything else, including relative paths and non-http schemes.
 */
export function parseWebhookUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname) return null;
  return parsed.toString();
}
