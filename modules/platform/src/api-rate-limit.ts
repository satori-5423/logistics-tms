import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "@logistics/contracts";

export const DEFAULT_API_RATE_LIMIT_PER_MINUTE = 600;
const WINDOW_MS = 60_000;
const DEFAULT_MAX_KEYS = 10_000;
const DEFAULT_TENANT_LIMIT_CACHE_MS = 30_000;

interface CachedTenantLimit {
  limit: number;
  expiresAt: number;
}

const tenantLimitCache = new Map<string, CachedTenantLimit>();

/** Drop cached tenant request limits after a quota change. */
export function invalidateTenantQuotaCache(tenantId?: string): void {
  if (tenantId === undefined) tenantLimitCache.clear();
  else tenantLimitCache.delete(tenantId);
}

export interface ApiRateLimitOptions {
  limitPerMinute?: number;
  now?: () => number;
  maxKeys?: number;
  db?: Db;
  tenantLimitCacheMs?: number;
}

export function apiRateLimitPerMinuteFromEnv(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env["RATE_LIMIT_PER_MINUTE"];
  if (raw === undefined || raw.trim() === "") return DEFAULT_API_RATE_LIMIT_PER_MINUTE;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_API_RATE_LIMIT_PER_MINUTE;
  return Math.floor(parsed);
}

export function shouldRateLimit(request: FastifyRequest): boolean {
  const path = request.url.split("?")[0] ?? "";
  if (!path.startsWith("/api/v1/")) return false;
  // Large download paths are deliberately exempt; they have their own ACLs and
  // should not consume an interactive/API client's request budget.
  if (request.method === "GET") {
    if (/^\/api\/v1\/files\/[^/]+$/.test(path)) return false;
    if (/^\/api\/v1\/files\/signed\/[^/]+$/.test(path)) return false;
    if (/^\/api\/v1\/tracking\/[^/]+\/pods\/[^/]+$/.test(path)) return false;
  }
  return true;
}

/** Prefer the resolved principal; otherwise hash the Authorization header. */
export function apiRateLimitKey(request: FastifyRequest): string {
  if (request.principal) {
    return `principal:${request.principal.tenantId}:${request.principal.userId}`;
  }
  const authorization = request.headers.authorization;
  if (typeof authorization === "string" && authorization.length > 0) {
    return `token:${createHash("sha256").update(authorization).digest("hex")}`;
  }
  return `ip:${request.ip}`;
}

export function registerApiRateLimitHook(
  app: FastifyInstance,
  options: ApiRateLimitOptions = {},
): void {
  const defaultLimit = options.limitPerMinute ?? apiRateLimitPerMinuteFromEnv();
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const now = options.now ?? (() => Date.now());
  const cacheMs = options.tenantLimitCacheMs ?? DEFAULT_TENANT_LIMIT_CACHE_MS;
  const buckets = new Map<string, { minute: number; count: number }>();

  async function limitFor(request: FastifyRequest): Promise<number> {
    const tenantId = request.principal?.tenantId;
    if (!options.db || !tenantId) return defaultLimit;

    const current = now();
    const cached = tenantLimitCache.get(tenantId);
    if (cached && cached.expiresAt > current) return cached.limit;

    let limit = defaultLimit;
    try {
      const { rows } = await options.db.query<{ max_requests_per_minute: number | string | null }>(
        `select max_requests_per_minute from platform.tenant_quota where tenant_id = $1`,
        [tenantId],
      );
      const raw = rows[0]?.["max_requests_per_minute"];
      if (raw != null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= 0) limit = parsed;
      }
    } catch {
      limit = defaultLimit;
    }
    tenantLimitCache.set(tenantId, { limit, expiresAt: current + cacheMs });
    return limit;
  }

  function evict(minute: number): void {
    if (buckets.size <= maxKeys) return;
    for (const [key, bucket] of buckets) {
      if (bucket.minute < minute) buckets.delete(key);
    }
    for (const key of buckets.keys()) {
      if (buckets.size <= maxKeys) break;
      buckets.delete(key);
    }
  }

  app.addHook("onRequest", async (request, reply) => {
    if (!shouldRateLimit(request)) return;

    const limit = await limitFor(request);
    if (limit <= 0) return;

    const current = now();
    const minute = Math.floor(current / WINDOW_MS);
    const key = apiRateLimitKey(request);
    const bucket = buckets.get(key);

    if (!bucket || bucket.minute !== minute) {
      buckets.set(key, { minute, count: 1 });
      evict(minute);
      return;
    }
    if (bucket.count >= limit) {
      const retryAfter = Math.max(1, Math.ceil((WINDOW_MS - (current % WINDOW_MS)) / 1000));
      reply.header("retry-after", String(retryAfter));
      request.log.warn(
        { method: request.method, url: request.url, retryAfter },
        "api request rate limit exceeded",
      );
      return reply.code(429).send({
        error: { code: "RATE_LIMITED", message: "rate limit exceeded" },
      });
    }
    bucket.count += 1;
  });
}
