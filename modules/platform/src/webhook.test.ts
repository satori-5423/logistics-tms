import { describe, expect, it } from "vitest";
import {
  WEBHOOK_MAX_ATTEMPTS,
  parseWebhookUrl,
  webhookBackoffSeconds,
  webhookSignature,
} from "./webhook.ts";

describe("webhook helpers", () => {
  it("signs the exact body with HMAC-SHA256", () => {
    const body = JSON.stringify({ id: "evt-1", payload: { amount: 100 } });
    const signature = webhookSignature("secret", body);
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(signature).toBe(webhookSignature("secret", body));
    expect(signature).not.toBe(webhookSignature("other", body));
    expect(signature).not.toBe(webhookSignature("secret", `${body} `));
  });

  it("backs off exponentially from one minute up to one hour", () => {
    expect(webhookBackoffSeconds(0)).toBe(60);
    expect(webhookBackoffSeconds(1)).toBe(60);
    expect(webhookBackoffSeconds(2)).toBe(120);
    expect(webhookBackoffSeconds(3)).toBe(240);
    expect(webhookBackoffSeconds(6)).toBe(1920);
    expect(webhookBackoffSeconds(7)).toBe(3600);
    expect(webhookBackoffSeconds(20)).toBe(3600);
    expect(WEBHOOK_MAX_ATTEMPTS).toBeGreaterThan(1);
  });

  it("accepts only absolute http and https URLs without credentials", () => {
    expect(parseWebhookUrl("http://example.test/hooks/a")).toBe("http://example.test/hooks/a");
    expect(parseWebhookUrl("https://example.test:8443/hooks/a?x=1")).toBe(
      "https://example.test:8443/hooks/a?x=1",
    );
    expect(parseWebhookUrl(" ftp://example.test/hook ")).toBeNull();
    expect(parseWebhookUrl("/relative/hook")).toBeNull();
    expect(parseWebhookUrl("not a url")).toBeNull();
    expect(parseWebhookUrl("http://user:pass@example.test/hook")).toBeNull();
  });
});
