import type { FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import type { AppConfig, Db } from "@logistics/contracts";
import type { AuthRateLimiters } from "./auth-rate-limit.ts";
import { SlidingWindowRateLimiter } from "./rate-limit.ts";
import { registerPlatformRoutes } from "./routes.ts";
import { createTestApp, createTestConfig, createTestContext } from "./test-support.ts";

const config: AppConfig = createTestConfig({
  defaultTenantId: "00000000-0000-4000-8000-000000000001",
  defaultTenantSlug: "test",
  databaseUrl: "postgres://unused",
});

const db = {
  query: async () => ({ rows: [], rowCount: 0 }),
} as unknown as Db;

function appWithRateLimiters(overrides: Partial<AuthRateLimiters>): FastifyInstance {
  const app = createTestApp();
  const ctx = createTestContext({ db, config });
  registerPlatformRoutes(app, ctx, { rateLimiters: overrides });
  return app;
}

function limiter(limit: number, windowMs = 60_000, now?: () => number) {
  return new SlidingWindowRateLimiter({
    limit,
    windowMs,
    ...(now ? { now } : {}),
  });
}

describe("auth rate limiting", () => {
  it("limits login attempts per client IP", async () => {
    const app = appWithRateLimiters({
      loginIp: limiter(2),
      loginAccount: limiter(100),
      register: limiter(100),
    });
    try {
      const attempt = (ip: string, login: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          remoteAddress: ip,
          payload: { login, password: "wrong-password" },
        });

      expect((await attempt("198.51.100.10", "nobody-a")).statusCode).toBe(401);
      expect((await attempt("198.51.100.10", "nobody-b")).statusCode).toBe(401);

      const blocked = await attempt("198.51.100.10", "nobody-c");
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
      expect(blocked.headers["retry-after"]).toBeDefined();

      expect((await attempt("198.51.100.11", "nobody-d")).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("limits distributed login attempts against one account", async () => {
    const app = appWithRateLimiters({
      loginIp: limiter(100),
      loginAccount: limiter(1),
      register: limiter(100),
    });
    try {
      const attempt = (ip: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          remoteAddress: ip,
          payload: { login: "Target.User", password: "wrong-password" },
        });

      expect((await attempt("198.51.100.20")).statusCode).toBe(401);
      expect((await attempt("198.51.100.21")).statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it("limits registration attempts per client IP", async () => {
    const app = appWithRateLimiters({
      loginIp: limiter(100),
      loginAccount: limiter(100),
      register: limiter(1),
    });
    try {
      const attempt = () =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/register",
          remoteAddress: "198.51.100.30",
          payload: { username: "ab", email: "not-an-email", password: "short" },
        });

      expect((await attempt()).statusCode).toBe(400);
      const blocked = await attempt();
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    } finally {
      await app.close();
    }
  });

  it("limits refresh attempts per client IP and recovers after the window", async () => {
    let now = 0;
    const app = appWithRateLimiters({
      loginIp: limiter(100),
      loginAccount: limiter(100),
      register: limiter(100),
      refreshIp: limiter(1, 1_000, () => now),
    });
    try {
      const attempt = (ip: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/refresh",
          remoteAddress: ip,
          payload: { refreshToken: "invalid-refresh-token" },
        });

      expect((await attempt("198.51.100.40")).statusCode).toBe(401);
      const blocked = await attempt("198.51.100.40");
      expect(blocked.statusCode).toBe(403);
      expect(blocked.headers["retry-after"]).toBeDefined();

      now += 1_001;
      expect((await attempt("198.51.100.40")).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("limits logout attempts per client IP", async () => {
    const app = appWithRateLimiters({
      loginIp: limiter(100),
      loginAccount: limiter(100),
      register: limiter(100),
      logoutIp: limiter(1),
    });
    try {
      const attempt = (ip: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/logout",
          remoteAddress: ip,
          payload: { refreshToken: "invalid-refresh-token" },
        });

      expect((await attempt("198.51.100.50")).statusCode).toBe(204);
      const blocked = await attempt("198.51.100.50");
      expect(blocked.statusCode).toBe(403);
      expect(blocked.headers["retry-after"]).toBeDefined();
      expect((await attempt("198.51.100.51")).statusCode).toBe(204);
    } finally {
      await app.close();
    }
  });

  it("limits password reset requests per client IP", async () => {
    const app = appWithRateLimiters({
      loginIp: limiter(100),
      loginAccount: limiter(100),
      register: limiter(100),
      passwordResetIp: limiter(1),
      passwordResetEmail: limiter(100),
    });
    try {
      const attempt = (ip: string, email: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/password-reset/request",
          remoteAddress: ip,
          payload: { email },
        });

      expect((await attempt("198.51.100.60", "one@example.test")).statusCode).toBe(202);
      const blocked = await attempt("198.51.100.60", "two@example.test");
      expect(blocked.statusCode).toBe(403);
      expect(blocked.headers["retry-after"]).toBeDefined();
      expect((await attempt("198.51.100.61", "two@example.test")).statusCode).toBe(202);
    } finally {
      await app.close();
    }
  });

  it("limits password reset requests per normalized email", async () => {
    const app = appWithRateLimiters({
      loginIp: limiter(100),
      loginAccount: limiter(100),
      register: limiter(100),
      passwordResetIp: limiter(100),
      passwordResetEmail: limiter(1),
    });
    try {
      const attempt = (ip: string, email: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/password-reset/request",
          remoteAddress: ip,
          payload: { email },
        });

      expect((await attempt("198.51.100.70", "User@Example.test")).statusCode).toBe(202);
      const blocked = await attempt("198.51.100.71", "user@example.test");
      expect(blocked.statusCode).toBe(403);
      expect(blocked.headers["retry-after"]).toBeDefined();
      expect((await attempt("198.51.100.72", "other@example.test")).statusCode).toBe(202);
    } finally {
      await app.close();
    }
  });

  it("limits password reset confirmations per client IP", async () => {
    const app = appWithRateLimiters({
      loginIp: limiter(100),
      loginAccount: limiter(100),
      register: limiter(100),
      passwordResetConfirmIp: limiter(1),
    });
    try {
      const attempt = (ip: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/auth/password-reset/confirm",
          remoteAddress: ip,
          payload: { token: "invalid-reset-token", password: "NewSecret#1" },
        });

      expect((await attempt("198.51.100.80")).statusCode).toBe(401);
      const blocked = await attempt("198.51.100.80");
      expect(blocked.statusCode).toBe(403);
      expect(blocked.headers["retry-after"]).toBeDefined();
      expect((await attempt("198.51.100.81")).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
