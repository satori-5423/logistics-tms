export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;
export const EMAIL_MAX_LENGTH = 200;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RequiredTextOptions {
  /** Maximum length after trimming; omitted means no upper bound. */
  max?: number;
}

/** True when the trimmed text is non-empty and within the optional maximum length. */
export function isRequiredText(value: string, options: RequiredTextOptions = {}): boolean {
  const text = value.trim();
  if (text.length === 0) return false;
  return options.max === undefined || text.length <= options.max;
}

/** Trims surrounding whitespace, then requires a non-empty address up to the backend limit. */
export function isValidEmail(value: string): boolean {
  const text = value.trim();
  return (
    text.length > 0 &&
    text.length <= EMAIL_MAX_LENGTH &&
    EMAIL_PATTERN.test(text)
  );
}

export type PasswordProblem = "tooShort" | "tooLong";

/** Mirrors the platform password rules (8-200 characters); spaces are not trimmed. */
export function passwordProblem(value: string): PasswordProblem | null {
  if (value.length < PASSWORD_MIN_LENGTH) return "tooShort";
  if (value.length > PASSWORD_MAX_LENGTH) return "tooLong";
  return null;
}

export type ConfirmPasswordProblem = "mismatch";

/** Exact comparison, matching the password value sent to the API. */
export function confirmPasswordProblem(
  password: string,
  confirmPassword: string,
): ConfirmPasswordProblem | null {
  return password === confirmPassword ? null : "mismatch";
}
