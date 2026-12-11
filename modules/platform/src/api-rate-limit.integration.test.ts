import Fastify, { type FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import type { Principal } from "@logistics/contracts";
import { apiRateLimitPerMinuteFromEnv, registerApiRateLimitHook } from "./api-rate-limit.ts";

function principal(userId: string): Principal {
  return {
    userId,
    tenantId: "00000000-0000-4000-8000-000000000001",
    username: userId,
    roles: ["staff"],
    permissions: [],
  };
}

interface BuildOptions {
  limitPerMinute: number;
  now: () => number;
  principalFor?: (authorization: string | undefined) => Principal | null;
}

async function buildApp(options: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorateRequest("principal", null);
  if (options.principalFor) {
    app.addHook("onRequest", async (request) => {
      const header = request.headers.authorization;
      request.principal = options.principalFor!(header);
    });
  }
  registerApiRateLimitHook(app, {
    limitPerMinute: options.limitPerMinute,
    now: options.now,
  });
  app.get("/api/v1/test", async () => ({ ok: true }));
  app.get("/api/v1/files/:id", async () => ({ ok: true }));
  app.get("/api/v1/tracking/:waybillNo/pods/:fileId", async () => ({ ok: true }));
  app.get("/health", async () => ({ ok: true }));
  await app.ready();
  return app;
}

function auth(value: string) {
  return { authorization: `Bearer ${value}` };
}

describe("api token rate limiting", () => {
  it("limits each authenticated principal and recovers on the next minute", async () => {
    let now = 0;
    const app = await buildApp({
      limitPerMinute: 2,
      now: () => now,
      principalFor: (header) => {
        if (header === "Bearer user-a") return principal("user-a");
        if (header === "Bearer user-b") return principal("user-b");
        return null;
      },
    });
    try {
      expect((await app.inject({ url: "/api/v1/test", headers: auth("user-a") })).statusCode).toBe(200);
      expect((await app.inject({ url: "/api/v1/test", headers: auth("user-a") })).statusCode).toBe(200);
      const blocked = await app.inject({
        url: "/api/v1/test",
        headers: auth("user-a"),
      });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
      expect(blocked.headers["retry-after"]).toBe("60");

      expect((await app.inject({ url: "/api/v1/test", headers: auth("user-b") })).statusCode).toBe(200);

      now = 60_000;
      expect((await app.inject({ url: "/api/v1/test", headers: auth("user-a") })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("uses the principal before the token hash", async () => {
    let now = 0;
    const shared = principal("shared-user");
    const app = await buildApp({
      limitPerMinute: 1,
      now: () => now,
      principalFor: (header) => (header?.startsWith("Bearer token-") ? shared : null),
    });
    try {
      expect((await app.inject({ url: "/api/v1/test", headers: auth("token-a") })).statusCode).toBe(200);
      expect((await app.inject({ url: "/api/v1/test", headers: auth("token-b") })).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it("hashes the Authorization header when there is no principal", async () => {
    let now = 0;
    const app = await buildApp({ limitPerMinute: 1, now: () => now });
    try {
      expect((await app.inject({ url: "/api/v1/test", headers: auth("alpha") })).statusCode).toBe(200);
      expect((await app.inject({ url: "/api/v1/test", headers: auth("alpha") })).statusCode).toBe(429);
      expect((await app.inject({ url: "/api/v1/test", headers: auth("beta") })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("can be disabled with a zero limit", async () => {
    const app = await buildApp({ limitPerMinute: 0, now: () => 0 });
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        expect((await app.inject({ url: "/api/v1/test", headers: auth("disabled") })).statusCode).toBe(
          200,
        );
      }
    } finally {
      await app.close();
    }
  });

  it("excludes health and large download paths", async () => {
    const app = await buildApp({ limitPerMinute: 1, now: () => 0 });
    try {
      expect((await app.inject({ url: "/api/v1/test", headers: auth("downloads") })).statusCode).toBe(
        200,
      );
      expect((await app.inject({ url: "/api/v1/test", headers: auth("downloads") })).statusCode).toBe(
        429,
      );
      expect(
        (await app.inject({ url: "/api/v1/files/abc", headers: auth("downloads") })).statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            url: "/api/v1/tracking/WB-1/pods/file-1",
            headers: auth("downloads"),
          })
        ).statusCode,
      ).toBe(200);
      expect((await app.inject({ url: "/health" })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("reads the limit and disable switch from the environment", () => {
    expect(apiRateLimitPerMinuteFromEnv({})).toBe(600);
    expect(apiRateLimitPerMinuteFromEnv({ RATE_LIMIT_PER_MINUTE: "12" })).toBe(12);
    expect(apiRateLimitPerMinuteFromEnv({ RATE_LIMIT_PER_MINUTE: "0" })).toBe(0);
    expect(apiRateLimitPerMinuteFromEnv({ RATE_LIMIT_PER_MINUTE: "bad" })).toBe(600);
    expect(apiRateLimitPerMinuteFromEnv({ RATE_LIMIT_PER_MINUTE: "-1" })).toBe(600);
  });
});
