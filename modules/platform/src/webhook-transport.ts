import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import {
  assertPublicWebhookAddress,
  createSafeLookup,
  isBlockedWebhookAddress,
  systemWebhookResolver,
  webhookHostname,
  type WebhookResolver,
} from "./webhook-target.ts";

export interface WebhookTransportInput {
  url: URL;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
}

export interface WebhookTransportResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export type WebhookTransport = (input: WebhookTransportInput) => Promise<WebhookTransportResult>;

export interface WebhookTransportOptions {
  resolve?: WebhookResolver;
}

function withoutZone(address: string): string {
  const zone = address.indexOf("%");
  return zone >= 0 ? address.slice(0, zone) : address;
}

/**
 * HTTP transport with SSRF guardrails. IP literals are rejected before any
 * socket work, and hostnames are validated inside the `lookup` hook so the
 * address checked is the address actually connected to.
 */
export function createWebhookTransport(
  options: WebhookTransportOptions = {},
): WebhookTransport {
  const resolve = options.resolve ?? systemWebhookResolver;
  const lookup = createSafeLookup(resolve);

  return async (input) => {
    const url = input.url;
    const hostname = webhookHostname(url);
    if (isIP(hostname) !== 0) {
      try {
        assertPublicWebhookAddress(hostname);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, error: message.slice(0, 1000) };
      }
    }

    return new Promise<WebhookTransportResult>((finish) => {
      let settled = false;
      const settle = (result: WebhookTransportResult): void => {
        if (settled) return;
        settled = true;
        finish(result);
      };

      const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
        {
          protocol: url.protocol,
          hostname,
          port: url.port || undefined,
          path: `${url.pathname}${url.search}`,
          method: "POST",
          headers: {
            ...input.headers,
            "content-length": Buffer.byteLength(input.body),
          },
          // Never reuse a pooled socket: every attempt must run the lookup hook.
          agent: false,
          lookup,
          signal: AbortSignal.timeout(input.timeoutMs),
        },
        (response) => {
          const remote = response.socket.remoteAddress;
          const address = remote ? withoutZone(remote) : null;
          if (address && isBlockedWebhookAddress(address)) {
            response.destroy();
            settle({ ok: false, error: `blocked webhook address: ${address}` });
            return;
          }

          response.resume();
          const status = response.statusCode ?? 0;
          settle(
            status >= 200 && status < 300
              ? { ok: true, status }
              : { ok: false, status, error: `HTTP ${status}` },
          );
        },
      );

      request.on("error", (error) => {
        settle({ ok: false, error: error.message.slice(0, 1000) });
      });
      request.end(input.body);
    });
  };
}
