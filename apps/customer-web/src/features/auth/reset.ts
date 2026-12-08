/** Extracts a password reset token from a query string. */
export function resetTokenFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  return params.get("resetToken") ?? params.get("token");
}

/**
 * Development convenience: the reset link may point at `/login?resetToken=...`.
 * Returns null outside a browser.
 */
export function resetTokenFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return resetTokenFromSearch(window.location.search);
}

export type PasswordProblem = "tooShort" | "mismatch" | null;

/** Validates a new password and its confirmation before calling the API. */
export function passwordProblem(password: string, confirmation: string): PasswordProblem {
  if (password.length < 8) return "tooShort";
  if (password !== confirmation) return "mismatch";
  return null;
}
