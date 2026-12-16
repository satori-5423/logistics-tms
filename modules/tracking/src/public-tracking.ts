import { AppError } from "@logistics/contracts";
import { SlidingWindowRateLimiter } from "@logistics/module-platform";

/**
 * Every failure of the public tracking lookup returns this single error.
 * Callers must not be able to tell "unknown waybill" from "public tracking
 * disabled for this tenant" - both would otherwise turn the endpoint into an
 * enumeration oracle.
 */
export const PUBLIC_TRACKING_UNAVAILABLE = "tracking information is not available";

export function publicTrackingUnavailable(): AppError {
  return new AppError("NOT_FOUND", PUBLIC_TRACKING_UNAVAILABLE);
}

export interface PublicTrackingLimits {
  limit: number;
  windowMs: number;
}

/** Default: 30 lookups per minute per client IP. */
export const DEFAULT_PUBLIC_TRACKING_LIMITS: PublicTrackingLimits = {
  limit: 30,
  windowMs: 60_000,
};

export function createPublicTrackingLimiter(
  limits: PublicTrackingLimits = DEFAULT_PUBLIC_TRACKING_LIMITS,
  now?: () => number,
): SlidingWindowRateLimiter {
  return new SlidingWindowRateLimiter({ ...limits, now });
}

/** Waybill numbers are used as log fields; cap them to keep logs clean. */
export function redactWaybillNo(waybillNo: string): string {
  return waybillNo.length <= 64 ? waybillNo : `${waybillNo.slice(0, 64)}...`;
}
