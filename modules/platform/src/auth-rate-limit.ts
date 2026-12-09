import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "@logistics/contracts";
import type { RateLimitDecision, SlidingWindowOptions } from "./rate-limit.ts";
import { SlidingWindowRateLimiter } from "./rate-limit.ts";

/** Login attempts per client IP. */
export const DEFAULT_LOGIN_IP_LIMITS: SlidingWindowOptions = {
  limit: 20,
  windowMs: 15 * 60 * 1000,
};

/** Login attempts per normalized login value across all IPs. */
export const DEFAULT_LOGIN_ACCOUNT_LIMITS: SlidingWindowOptions = {
  limit: 10,
  windowMs: 15 * 60 * 1000,
};

/** Customer self-registrations per client IP. */
export const DEFAULT_REGISTER_LIMITS: SlidingWindowOptions = {
  limit: 10,
  windowMs: 60 * 60 * 1000,
};

export interface AuthRateLimiterConfig {
  loginIp?: SlidingWindowOptions;
  loginAccount?: SlidingWindowOptions;
  register?: SlidingWindowOptions;
  now?: () => number;
}

export interface AuthRateLimiters {
  loginIp: SlidingWindowRateLimiter;
  loginAccount: SlidingWindowRateLimiter;
  register: SlidingWindowRateLimiter;
}

function positiveEnv(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : undefined;
}

/**
 * Reads optional limit overrides. Deployments can raise the limits without a
 * code change; tests keep the secure defaults. Windows stay at their defaults.
 */
export function authRateLimitConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): AuthRateLimiterConfig {
  const loginIp = positiveEnv(env["AUTH_LOGIN_IP_LIMIT"]);
  const loginAccount = positiveEnv(env["AUTH_LOGIN_ACCOUNT_LIMIT"]);
  const register = positiveEnv(env["AUTH_REGISTER_LIMIT"]);
  return {
    ...(loginIp ? { loginIp: { ...DEFAULT_LOGIN_IP_LIMITS, limit: loginIp } } : {}),
    ...(loginAccount ? { loginAccount: { ...DEFAULT_LOGIN_ACCOUNT_LIMITS, limit: loginAccount } } : {}),
    ...(register ? { register: { ...DEFAULT_REGISTER_LIMITS, limit: register } } : {}),
  };
}

export function createAuthRateLimiters(config: AuthRateLimiterConfig = {}): AuthRateLimiters {
  const clock = config.now;
  return {
    loginIp: new SlidingWindowRateLimiter({
      ...DEFAULT_LOGIN_IP_LIMITS,
      ...config.loginIp,
      ...(clock ? { now: clock } : {}),
    }),
    loginAccount: new SlidingWindowRateLimiter({
      ...DEFAULT_LOGIN_ACCOUNT_LIMITS,
      ...config.loginAccount,
      ...(clock ? { now: clock } : {}),
    }),
    register: new SlidingWindowRateLimiter({
      ...DEFAULT_REGISTER_LIMITS,
      ...config.register,
      ...(clock ? { now: clock } : {}),
    }),
  };
}

export function loginRateLimitKey(login: string): string {
  return login.trim().toLowerCase().slice(0, 200);
}

export function assertAuthRateLimit(
  request: FastifyRequest,
  reply: FastifyReply,
  decision: RateLimitDecision,
  scope: "login" | "registration",
): void {
  if (decision.allowed) return;
  reply.header("retry-after", String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))));
  request.log.warn(
    { ip: request.ip, scope, retryAfterMs: decision.retryAfterMs, limit: decision.limit },
    "auth request throttled",
  );
  throw new AppError("FORBIDDEN", `too many ${scope} attempts; retry later`);
}
