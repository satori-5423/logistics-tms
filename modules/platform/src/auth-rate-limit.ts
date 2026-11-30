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

/** Refresh attempts per client IP. */
export const DEFAULT_REFRESH_IP_LIMITS: SlidingWindowOptions = {
  limit: 120,
  windowMs: 15 * 60 * 1000,
};

/** Logout attempts per client IP. */
export const DEFAULT_LOGOUT_IP_LIMITS: SlidingWindowOptions = {
  limit: 120,
  windowMs: 15 * 60 * 1000,
};

/** Password reset requests per client IP. */
export const DEFAULT_PASSWORD_RESET_IP_LIMITS: SlidingWindowOptions = {
  limit: 10,
  windowMs: 60 * 60 * 1000,
};

/** Password reset requests per normalized email address. */
export const DEFAULT_PASSWORD_RESET_EMAIL_LIMITS: SlidingWindowOptions = {
  limit: 5,
  windowMs: 60 * 60 * 1000,
};

/** Password reset confirmations per client IP. */
export const DEFAULT_PASSWORD_RESET_CONFIRM_IP_LIMITS: SlidingWindowOptions = {
  limit: 20,
  windowMs: 15 * 60 * 1000,
};

export interface AuthRateLimiterConfig {
  loginIp?: SlidingWindowOptions;
  loginAccount?: SlidingWindowOptions;
  register?: SlidingWindowOptions;
  refreshIp?: SlidingWindowOptions;
  logoutIp?: SlidingWindowOptions;
  passwordResetIp?: SlidingWindowOptions;
  passwordResetEmail?: SlidingWindowOptions;
  passwordResetConfirmIp?: SlidingWindowOptions;
  now?: () => number;
}

export interface AuthRateLimiters {
  loginIp: SlidingWindowRateLimiter;
  loginAccount: SlidingWindowRateLimiter;
  register: SlidingWindowRateLimiter;
  refreshIp: SlidingWindowRateLimiter;
  logoutIp: SlidingWindowRateLimiter;
  passwordResetIp: SlidingWindowRateLimiter;
  passwordResetEmail: SlidingWindowRateLimiter;
  passwordResetConfirmIp: SlidingWindowRateLimiter;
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
  const refreshIp = positiveEnv(env["AUTH_REFRESH_IP_LIMIT"]);
  const logoutIp = positiveEnv(env["AUTH_LOGOUT_IP_LIMIT"]);
  const passwordResetIp = positiveEnv(env["AUTH_PASSWORD_RESET_IP_LIMIT"]);
  const passwordResetEmail = positiveEnv(env["AUTH_PASSWORD_RESET_EMAIL_LIMIT"]);
  const passwordResetConfirmIp = positiveEnv(env["AUTH_PASSWORD_RESET_CONFIRM_IP_LIMIT"]);
  return {
    ...(loginIp ? { loginIp: { ...DEFAULT_LOGIN_IP_LIMITS, limit: loginIp } } : {}),
    ...(loginAccount ? { loginAccount: { ...DEFAULT_LOGIN_ACCOUNT_LIMITS, limit: loginAccount } } : {}),
    ...(register ? { register: { ...DEFAULT_REGISTER_LIMITS, limit: register } } : {}),
    ...(refreshIp ? { refreshIp: { ...DEFAULT_REFRESH_IP_LIMITS, limit: refreshIp } } : {}),
    ...(logoutIp ? { logoutIp: { ...DEFAULT_LOGOUT_IP_LIMITS, limit: logoutIp } } : {}),
    ...(passwordResetIp
      ? { passwordResetIp: { ...DEFAULT_PASSWORD_RESET_IP_LIMITS, limit: passwordResetIp } }
      : {}),
    ...(passwordResetEmail
      ? {
          passwordResetEmail: {
            ...DEFAULT_PASSWORD_RESET_EMAIL_LIMITS,
            limit: passwordResetEmail,
          },
        }
      : {}),
    ...(passwordResetConfirmIp
      ? {
          passwordResetConfirmIp: {
            ...DEFAULT_PASSWORD_RESET_CONFIRM_IP_LIMITS,
            limit: passwordResetConfirmIp,
          },
        }
      : {}),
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
    refreshIp: new SlidingWindowRateLimiter({
      ...DEFAULT_REFRESH_IP_LIMITS,
      ...config.refreshIp,
      ...(clock ? { now: clock } : {}),
    }),
    logoutIp: new SlidingWindowRateLimiter({
      ...DEFAULT_LOGOUT_IP_LIMITS,
      ...config.logoutIp,
      ...(clock ? { now: clock } : {}),
    }),
    passwordResetIp: new SlidingWindowRateLimiter({
      ...DEFAULT_PASSWORD_RESET_IP_LIMITS,
      ...config.passwordResetIp,
      ...(clock ? { now: clock } : {}),
    }),
    passwordResetEmail: new SlidingWindowRateLimiter({
      ...DEFAULT_PASSWORD_RESET_EMAIL_LIMITS,
      ...config.passwordResetEmail,
      ...(clock ? { now: clock } : {}),
    }),
    passwordResetConfirmIp: new SlidingWindowRateLimiter({
      ...DEFAULT_PASSWORD_RESET_CONFIRM_IP_LIMITS,
      ...config.passwordResetConfirmIp,
      ...(clock ? { now: clock } : {}),
    }),
  };
}

export function loginRateLimitKey(login: string): string {
  return login.trim().toLowerCase().slice(0, 200);
}

export function passwordResetRateLimitKey(email: string): string {
  return email.trim().toLowerCase().slice(0, 200);
}

export function assertAuthRateLimit(
  request: FastifyRequest,
  reply: FastifyReply,
  decision: RateLimitDecision,
  scope:
    | "login"
    | "registration"
    | "refresh"
    | "logout"
    | "password reset"
    | "password reset confirmation",
): void {
  if (decision.allowed) return;
  reply.header("retry-after", String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))));
  request.log.warn(
    { ip: request.ip, scope, retryAfterMs: decision.retryAfterMs, limit: decision.limit },
    "auth request throttled",
  );
  throw new AppError("FORBIDDEN", `too many ${scope} attempts; retry later`);
}
