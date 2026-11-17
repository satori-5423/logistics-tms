import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { LookupFunction } from "node:net";

export interface ResolvedWebhookAddress {
  address: string;
  family: number;
}

export type WebhookResolver = (hostname: string) => Promise<ResolvedWebhookAddress[]>;

/** Raised when a webhook target resolves to an address the dispatcher refuses to call. */
export class BlockedWebhookTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedWebhookTargetError";
  }
}

export const systemWebhookResolver: WebhookResolver = async (hostname) => {
  const addresses = await dnsLookup(hostname, { all: true, verbatim: true });
  return addresses.map((entry) => ({ address: entry.address, family: entry.family }));
};

/** `URL.hostname` keeps IPv6 brackets; socket APIs want the bare address. */
export function webhookHostname(url: URL): string {
  const hostname = url.hostname;
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

function parseIpv4(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets;
}

function parseIpv6(address: string): Uint8Array | null {
  let value = address;
  const zone = value.indexOf("%");
  if (zone >= 0) value = value.slice(0, zone);
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);

  const lastColon = value.lastIndexOf(":");
  if (lastColon >= 0 && value.slice(lastColon + 1).includes(".")) {
    const ipv4 = parseIpv4(value.slice(lastColon + 1));
    if (!ipv4) return null;
    const high = ((ipv4[0]! << 8) | ipv4[1]!).toString(16);
    const low = ((ipv4[2]! << 8) | ipv4[3]!).toString(16);
    value = `${value.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - left.length - right.length;
  if (halves.length === 2 && missing < 1) return null;

  const groups = [
    ...left,
    ...Array<string>(halves.length === 2 ? missing : 0).fill("0"),
    ...right,
  ];
  if (groups.length !== 8) return null;

  const bytes = new Uint8Array(16);
  for (let index = 0; index < 8; index += 1) {
    const group = groups[index]!;
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
    const groupValue = Number.parseInt(group, 16);
    bytes[index * 2] = groupValue >> 8;
    bytes[index * 2 + 1] = groupValue & 0xff;
  }
  return bytes;
}

function ipv4Blocked(octets: number[]): boolean {
  const [first, second] = octets;
  if (first === undefined || second === undefined) return true;
  if (first === 0 || first === 10 || first === 127) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  // Multicast, reserved and broadcast space.
  if (first >= 224) return true;
  return false;
}

/** True for loopback, private, link-local, multicast, unspecified and reserved addresses. */
export function isBlockedWebhookAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const octets = parseIpv4(address);
    return octets ? ipv4Blocked(octets) : true;
  }
  if (family === 6) {
    const bytes = parseIpv6(address);
    if (!bytes) return true;

    const allZero = bytes.every((byte) => byte === 0);
    if (allZero) return true;

    const mapped =
      bytes.subarray(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
    if (mapped) return ipv4Blocked([...bytes.subarray(12, 16)]);

    // IPv4-compatible addresses, e.g. `::127.0.0.1`.
    if (bytes.subarray(0, 12).every((byte) => byte === 0)) {
      return ipv4Blocked([...bytes.subarray(12, 16)]);
    }

    // NAT64 (`64:ff9b::/96`) and 6to4 (`2002::/16`) carry an IPv4 target.
    if (
      bytes[0] === 0x00 &&
      bytes[1] === 0x64 &&
      bytes[2] === 0xff &&
      bytes[3] === 0x9b &&
      bytes.subarray(4, 12).every((byte) => byte === 0)
    ) {
      return ipv4Blocked([...bytes.subarray(12, 16)]);
    }
    if (bytes[0] === 0x20 && bytes[1] === 0x02) {
      return ipv4Blocked([...bytes.subarray(2, 6)]);
    }

    if ((bytes[0]! & 0xfe) === 0xfc) return true; // unique local `fc00::/7`
    if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true; // link-local `fe80::/10`
    if (bytes[0] === 0xff) return true; // multicast `ff00::/8`
    if (bytes.subarray(0, 15).every((byte) => byte === 0) && bytes[15] === 1) return true; // loopback
    return false;
  }
  // Not an IP literal, or unparseable input: treat as unsafe at this layer.
  return true;
}

export function assertPublicWebhookAddress(address: string): void {
  if (isBlockedWebhookAddress(address)) {
    throw new BlockedWebhookTargetError(`blocked webhook address: ${address}`);
  }
}

/**
 * Resolve a webhook URL and reject it when any address belongs to a blocked
 * range. Literal IP hosts skip DNS. Resolving every answer prevents a host from
 * hiding a private address in a mixed DNS response.
 */
export async function assertPublicWebhookTarget(
  url: URL,
  resolve: WebhookResolver = systemWebhookResolver,
): Promise<void> {
  const hostname = webhookHostname(url);
  if (!hostname) throw new BlockedWebhookTargetError("webhook url has no hostname");

  if (isIP(hostname) !== 0) {
    assertPublicWebhookAddress(hostname);
    return;
  }

  let addresses: ResolvedWebhookAddress[];
  try {
    addresses = await resolve(hostname);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new BlockedWebhookTargetError(`webhook host could not be resolved: ${message}`);
  }
  if (addresses.length === 0) {
    throw new BlockedWebhookTargetError("webhook host resolved to no addresses");
  }
  for (const entry of addresses) assertPublicWebhookAddress(entry.address);
}

/**
 * `lookup` hook for net/http. Node calls it immediately before connecting, so
 * every attempt re-resolves and re-validates the target; this closes the
 * resolve-then-connect DNS rebinding window.
 */
export function createSafeLookup(resolve: WebhookResolver = systemWebhookResolver): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname)
      .then((addresses) => {
        if (addresses.length === 0) {
          callback(new Error("webhook host resolved to no addresses"), "", 0);
          return;
        }
        const blocked = addresses.find((entry) => isBlockedWebhookAddress(entry.address));
        if (blocked) {
          callback(
            new BlockedWebhookTargetError(`blocked webhook address: ${blocked.address}`),
            "",
            0,
          );
          return;
        }

        const family =
          options.family === "IPv4"
            ? 4
            : options.family === "IPv6"
              ? 6
              : typeof options.family === "number"
                ? options.family
                : 0;
        const candidates =
          family === 4 || family === 6
            ? addresses.filter((entry) => entry.family === family)
            : addresses;
        if (candidates.length === 0) {
          callback(new Error("webhook host has no address for the requested family"), "", 0);
          return;
        }
        if (options.all) {
          callback(null, candidates);
          return;
        }
        const chosen = candidates[0]!;
        callback(null, chosen.address, chosen.family);
      })
      .catch((error: unknown) => {
        callback(error instanceof Error ? error : new Error(String(error)), "", 0);
      });
  };
}
