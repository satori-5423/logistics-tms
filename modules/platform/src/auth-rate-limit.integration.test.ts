import Fastify, { type FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import type { AppConfig, Db, ModuleContext, Ports } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import type { AuthRateLimiters } from "./auth-rate-limit.ts";
import { SlidingWindowRateLimiter } from "./rate-limit.ts";
import { registerPlatformRoutes } from "./routes.ts";

const config: AppConfig = {
  nodeEnv: "test",
  apiPort: 0,
  databaseUrl: "postgres://unused",
  jwtSecret: "test-only-secret-0123456789abcdef0123456789abcdef",
  defaultTenantId: "00000000-0000-4000-8000-000000000001",
  defaultTenantSlug: "test",
  corsOrigins: [],
  publicTrackingEnabled: false,
};

const db = {
  query: async () => ({ rows: [], rowCount: 0 }),
} as unknown as Db;

function appWithRateLimiters(overrides: Partial<AuthRateLimiters>): FastifyInstance {
  const app = Fastify({ logger: false });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      reply.code(error.status).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
      return;
    }
    reply.code(500).send({ error: { code: "INTERNAL", message: "internal server error" } });
  });
  const ctx = {
    db,
    config,
    events: { publish: async () => undefined },
    clock: { now: () => new Date() },
    ports: {
      mdm: { getCustomer: async () => null },
      audit: { record: async () => undefined },
    } as unknown as Ports,
  } as unknown as ModuleContext;
  registerPlatformRoutes(app, ctx, { rateLimiters: overrides });
  return app;
}

function limiter(limit: number, windowMs = 60_000) {
  return new SlidingWindowRateLimiter({ limit, windowMs });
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
});
