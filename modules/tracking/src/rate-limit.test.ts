import { describe, expect, it } from "vitest";
import { SlidingWindowRateLimiter } from "@logistics/module-platform";

function limiter(options: { limit?: number; windowMs?: number; maxKeys?: number; start?: number } = {}) {
  let now = options.start ?? 0;
  const instance = new SlidingWindowRateLimiter({
    limit: options.limit ?? 3,
    windowMs: options.windowMs ?? 1_000,
    maxKeys: options.maxKeys,
    now: () => now,
  });
  return {
    instance,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe("SlidingWindowRateLimiter", () => {
  it("allows exactly the configured number of requests per window", () => {
    const { instance } = limiter({ limit: 2 });
    expect(instance.check("ip")).toMatchObject({ allowed: true, remaining: 1, retryAfterMs: 0 });
    expect(instance.check("ip")).toMatchObject({ allowed: true, remaining: 0 });
    expect(instance.check("ip")).toMatchObject({ allowed: false, remaining: 0 });
  });

  it("reports how long the caller has to wait", () => {
    const { instance, advance } = limiter({ limit: 1, windowMs: 1_000 });
    instance.check("ip");
    advance(250);
    expect(instance.check("ip").retryAfterMs).toBe(750);
    advance(750);
    expect(instance.check("ip")).toMatchObject({ allowed: true });
  });

  it("slides the window instead of resetting it in fixed buckets", () => {
    const { instance, advance } = limiter({ limit: 2, windowMs: 1_000 });
    instance.check("ip");
    advance(600);
    instance.check("ip");
    advance(500);
    // The first hit left the window, the second one is still inside it.
    expect(instance.check("ip")).toMatchObject({ allowed: true });
    expect(instance.check("ip")).toMatchObject({ allowed: false });
  });

  it("does not extend the window when a request is rejected", () => {
    const { instance, advance } = limiter({ limit: 1, windowMs: 1_000 });
    instance.check("ip");
    advance(400);
    expect(instance.check("ip").allowed).toBe(false);
    advance(400);
    expect(instance.check("ip").allowed).toBe(false);
    advance(200);
    expect(instance.check("ip").allowed).toBe(true);
  });

  it("keeps one window per key", () => {
    const { instance } = limiter({ limit: 1 });
    expect(instance.check("a").allowed).toBe(true);
    expect(instance.check("a").allowed).toBe(false);
    expect(instance.check("b").allowed).toBe(true);
  });

  it("bounds the number of tracked keys", () => {
    const { instance } = limiter({ limit: 1, maxKeys: 2 });
    instance.check("a");
    instance.check("b");
    instance.check("c");
    expect(instance.size).toBeLessThanOrEqual(2);
  });

  it("drops expired keys before evicting live ones", () => {
    const { instance, advance } = limiter({ limit: 1, maxKeys: 2, windowMs: 100 });
    instance.check("old");
    advance(200);
    instance.check("fresh");
    instance.check("newer");
    expect(instance.size).toBeLessThanOrEqual(2);
    expect(instance.check("fresh").allowed).toBe(false);
  });

  it("can be reset per key or entirely", () => {
    const { instance } = limiter({ limit: 1 });
    instance.check("a");
    instance.check("b");
    instance.reset("a");
    expect(instance.check("a").allowed).toBe(true);
    expect(instance.check("b").allowed).toBe(false);
    instance.reset();
    expect(instance.size).toBe(0);
  });

  it("rejects invalid configuration", () => {
    expect(() => new SlidingWindowRateLimiter({ limit: 0, windowMs: 1_000 })).toThrow(/limit/);
    expect(() => new SlidingWindowRateLimiter({ limit: 1, windowMs: Number.NaN })).toThrow(/windowMs/);
  });
});
