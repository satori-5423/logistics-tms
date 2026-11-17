import { describe, expect, it } from "vitest";
import {
  assertPublicWebhookTarget,
  createSafeLookup,
  isBlockedWebhookAddress,
  type WebhookResolver,
} from "./webhook-target.ts";
import { createWebhookTransport } from "./webhook-transport.ts";

describe("webhook target addresses", () => {
  it("blocks loopback, private, link-local, multicast and reserved IPv4", () => {
    for (const address of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "127.255.255.255",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "224.0.0.1",
      "255.255.255.255",
    ]) {
      expect(isBlockedWebhookAddress(address), address).toBe(true);
    }
  });

  it("blocks loopback, unique-local, link-local and multicast IPv6", () => {
    for (const address of [
      "::",
      "::1",
      "fd00::1",
      "fc00::1",
      "fe80::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:10.0.0.1",
      "64:ff9b::a00:1",
      "2002:0a00:0001::1",
    ]) {
      expect(isBlockedWebhookAddress(address), address).toBe(true);
    }
  });

  it("allows public IPv4 and IPv6 addresses", () => {
    for (const address of [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      "203.0.113.10",
      "2606:4700:4700::1111",
      "2001:4860:4860::8888",
      "::ffff:8.8.8.8",
      "2002:0808:0808::1",
    ]) {
      expect(isBlockedWebhookAddress(address), address).toBe(false);
    }
  });

  it("accepts a public DNS answer and rejects mixed or private answers", async () => {
    await expect(
      assertPublicWebhookTarget(new URL("https://hooks.example.test/hook"), async () => [
        { address: "93.184.216.34", family: 4 },
      ]),
    ).resolves.toBeUndefined();

    const privateResolver: WebhookResolver = async () => [{ address: "10.0.0.5", family: 4 }];
    await expect(
      assertPublicWebhookTarget(new URL("https://hooks.example.test/hook"), privateResolver),
    ).rejects.toThrow(/blocked webhook address/);

    const mixedResolver: WebhookResolver = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "fd00::1", family: 6 },
    ];
    await expect(
      assertPublicWebhookTarget(new URL("https://hooks.example.test/hook"), mixedResolver),
    ).rejects.toThrow(/blocked webhook address/);

    await expect(
      assertPublicWebhookTarget(new URL("https://hooks.example.test/hook"), async () => []),
    ).rejects.toThrow(/no addresses/);

    await expect(
      assertPublicWebhookTarget(new URL("https://hooks.example.test/hook"), async () => {
        throw new Error("ENOTFOUND");
      }),
    ).rejects.toThrow(/could not be resolved/);
  });

  it("rejects literal private hosts without calling the resolver", async () => {
    let called = false;
    const resolver: WebhookResolver = async () => {
      called = true;
      return [{ address: "93.184.216.34", family: 4 }];
    };
    for (const url of [
      "http://127.0.0.1:8080/hook",
      "http://10.0.0.1/hook",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]:8080/hook",
      "http://[fd00::1]/hook",
    ]) {
      await expect(assertPublicWebhookTarget(new URL(url), resolver)).rejects.toThrow(
        /blocked webhook address/,
      );
    }
    expect(called).toBe(false);
  });

  it("validates inside the connection-time lookup", async () => {
    const lookupPrivate = createSafeLookup(async () => [{ address: "10.0.0.9", family: 4 }]);
    const privateError = await new Promise<Error | null>((resolve) => {
      lookupPrivate("hooks.example.test", {}, (error) => resolve(error));
    });
    expect(privateError?.message).toMatch(/blocked webhook address/);

    const lookupPublic = createSafeLookup(async () => [
      { address: "93.184.216.34", family: 4 },
    ]);
    const publicResult = await new Promise<{ address: string | unknown[]; family?: number }>(
      (resolve, reject) => {
        lookupPublic("hooks.example.test", {}, (error, address, family) => {
          if (error) reject(error);
          else resolve({ address, family });
        });
      },
    );
    expect(publicResult).toEqual({ address: "93.184.216.34", family: 4 });
  });

  it("blocks connection-time lookup that changes to a private address", async () => {
    const results = [
      [{ address: "93.184.216.34", family: 4 }],
      [{ address: "127.0.0.1", family: 4 }],
    ];
    let calls = 0;
    const resolve: WebhookResolver = async () => results[calls++] ?? [
      { address: "127.0.0.1", family: 4 },
    ];
    const url = new URL("http://hooks.example.test/hook");

    await expect(assertPublicWebhookTarget(url, resolve)).resolves.toBeUndefined();
    const transport = createWebhookTransport({ resolve });
    const result = await transport({
      url,
      body: "{}",
      headers: { "content-type": "application/json" },
      timeoutMs: 1000,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/blocked webhook address/);
    expect(calls).toBe(2);
  });

  it("blocks literal private URLs before opening a socket", async () => {
    const transport = createWebhookTransport();
    for (const url of ["http://127.0.0.1/hook", "http://169.254.169.254/hook", "http://[::1]/hook"]) {
      const result = await transport({
        url: new URL(url),
        body: "{}",
        headers: { "content-type": "application/json" },
        timeoutMs: 1000,
      });
      expect(result.ok, url).toBe(false);
      expect(result.error, url).toMatch(/blocked webhook address/);
    }
  });
});
