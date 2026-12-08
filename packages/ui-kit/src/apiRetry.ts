export interface RefreshRetryOptions {
  /**
   * Return false to let the original 401 bubble up. Useful for the auth
   * endpoints that create or clear a session, where a refresh would be
   * surprising.
   */
  shouldRetry?: (path: readonly string[]) => boolean;
}

type AnyFunction = (...args: unknown[]) => unknown;

function isUnauthorized(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    (error as { status?: unknown }).status === 401
  );
}

function wrap<T extends object>(
  target: T,
  refresh: () => Promise<boolean>,
  options: RefreshRetryOptions,
  path: readonly string[],
): T {
  return new Proxy(target, {
    get(current, property, receiver) {
      const value: unknown = Reflect.get(current, property, receiver);
      const nextPath = [...path, String(property)];

      if (typeof value === "function") {
        const fn = value as AnyFunction;
        return async (...args: unknown[]) => {
          try {
            return await fn.apply(current, args);
          } catch (error) {
            const retry = options.shouldRetry?.(nextPath) ?? true;
            if (!retry || !isUnauthorized(error)) throw error;
            if (!(await refresh())) throw error;
            return await fn.apply(current, args);
          }
        };
      }

      if (value !== null && typeof value === "object") {
        return wrap(value, refresh, options, nextPath);
      }

      return value;
    },
  }) as T;
}

/**
 * Wraps a nested API client so the first 401 on any call refreshes the session
 * once and retries that same call. Callers pass an already-built client; the
 * refresh callback must use an unwrapped client to avoid recursion.
 */
export function withRefreshRetry<T extends object>(
  target: T,
  refresh: () => Promise<boolean>,
  options: RefreshRetryOptions = {},
): T {
  return wrap(target, refresh, options, []);
}
