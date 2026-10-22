import { ApiError } from "@logistics/api-client";

const ERROR_MESSAGE_KEYS: Record<string, string> = {
  VALIDATION_FAILED: "errors.validation",
  UNAUTHORIZED: "errors.unauthorized",
  FORBIDDEN: "errors.forbidden",
  NOT_FOUND: "errors.notFound",
  CONFLICT: "errors.conflict",
  UNPROCESSABLE: "errors.unprocessable",
  INTERNAL: "errors.internal",
};

export type ErrorKeyOverrides = Record<string, string>;

/** Resolves an API error to a locale key, letting callers specialise a code. */
export function apiErrorKey(error: unknown, overrides: ErrorKeyOverrides = {}): string {
  if (!(error instanceof ApiError)) return "errors.unknown";
  return overrides[error.code] ?? ERROR_MESSAGE_KEYS[error.code] ?? "errors.unknown";
}

export function apiErrorCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}

/**
 * Localised message for an API failure. Unknown codes keep the code so support
 * can correlate reports with server logs, but never expose the server message.
 */
export function formatApiError(
  error: unknown,
  translate: (key: string) => string,
  overrides: ErrorKeyOverrides = {},
): string {
  const key = apiErrorKey(error, overrides);
  const code = apiErrorCode(error);
  const message = translate(key);
  return key === "errors.unknown" && code ? `${message} (${code})` : message;
}
