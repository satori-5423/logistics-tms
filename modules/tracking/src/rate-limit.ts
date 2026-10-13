/**
 * In-memory sliding window rate limiter.
 *
 * The public tracking page is unauthenticated, so the limiter exists to make
 * waybill number enumeration expensive. It keeps one bucket per key (the
 * client IP) and stores the timestamps of the allowed requests inside the
 * current window. Rejected requests are not recorded, otherwise a persistent
 * attacker would keep its own window full forever.
 *
 * The state is process local on purpose: the deployment target is a single API
 * instance and the issue explicitly asks for an in-memory implementation.
 */

export interface SlidingWindowOptions {
  /** Maximum number of requests allowed per window. */
  limit: number;
  windowMs: number;
  /** Upper bound for tracked keys, so spoofed sources cannot grow memory. */
  maxKeys?: number;
  /** Injectable clock in milliseconds, defaults to Date.now. */
  now?: () => number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Milliseconds until the oldest hit leaves the window. Zero when allowed. */
  retryAfterMs: number;
}

const DEFAULT_MAX_KEYS = 10_000;

function positiveInt(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 1) {
    throw new Error(`${name} must be a positive number`);
  }
  return Math.floor(value);
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(options: SlidingWindowOptions) {
    this.limit = positiveInt(options.limit, "limit");
    this.windowMs = positiveInt(options.windowMs, "windowMs");
    this.maxKeys = options.maxKeys === undefined ? DEFAULT_MAX_KEYS : positiveInt(options.maxKeys, "maxKeys");
    this.now = options.now ?? (() => Date.now());
  }

  check(key: string): RateLimitDecision {
    const now = this.now();
    const cutoff = now - this.windowMs;
    const previous = this.hits.get(key) ?? [];
    const timestamps = previous.filter((timestamp) => timestamp > cutoff);

    if (timestamps.length >= this.limit) {
      if (timestamps.length === 0) this.hits.delete(key);
      return {
        allowed: false,
        limit: this.limit,
        remaining: 0,
        retryAfterMs: Math.max(0, timestamps[0]! + this.windowMs - now),
      };
    }

    timestamps.push(now);
    this.hits.set(key, timestamps);
    if (this.hits.size > this.maxKeys) this.evict(cutoff);
    return {
      allowed: true,
      limit: this.limit,
      remaining: this.limit - timestamps.length,
      retryAfterMs: 0,
    };
  }

  /** Drops the window of one key, or every key when called without argument. */
  reset(key?: string): void {
    if (key === undefined) this.hits.clear();
    else this.hits.delete(key);
  }

  /** Number of tracked keys. Used by tests and operational introspection. */
  get size(): number {
    return this.hits.size;
  }

  private evict(cutoff: number): void {
    for (const [key, timestamps] of this.hits) {
      if (!timestamps.some((timestamp) => timestamp > cutoff)) this.hits.delete(key);
    }
    // Still over budget: drop the least recently inserted keys.
    for (const key of this.hits.keys()) {
      if (this.hits.size <= this.maxKeys) break;
      this.hits.delete(key);
    }
  }
}
